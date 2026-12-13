#!/usr/bin/env bash
set -euo pipefail

image=${1:?Aufruf: scripts/smoke.sh IMAGE [PLATFORM]}
platform=${2:-linux/amd64}
health_args=()
health_wait=120
# QEMU: Lauf 43413276619 braucht für erfolgreiche Checks knapp 4 s und reißt die
# Image-Frist wiederholt. Mehr Luft pro Check und weniger konkurrierende Prozesse.
if [[ "$platform" == linux/arm64 ]]; then
  health_args=(--health-timeout 20s --health-interval 10s --health-start-period 60s)
  health_wait=240
fi
prefix="packbinder-smoke-$$-$RANDOM"
volume="$prefix-data"
first="$prefix-first"
second="$prefix-second"
recovery="$prefix-recovery"
unwritable="$prefix-unwritable"
invalid_port="$prefix-invalid-port"
accounts="$prefix-accounts"
accounts_volume="$prefix-accounts-data"
bind_dir=''
jar=''
sync_output=''
sync_pid=''
package_probe="$prefix-package"
package_volume="$prefix-package-data"
package_off_volume="$prefix-package-off-data"
package_temp=''
legacy="$prefix-legacy"
legacy_volume="$prefix-legacy-data"
smtp="$prefix-smtp"
smtp_pass="smoke$RANDOM$RANDOM$RANDOM"

cleanup() {
  docker rm -f "$first" "$second" "$recovery" "$unwritable" "$invalid_port" "$accounts" "$package_probe" "$legacy" "$smtp" >/dev/null 2>&1 || true
  docker volume rm "$volume" "$accounts_volume" "$package_volume" "$package_off_volume" "$legacy_volume" >/dev/null 2>&1 || true
  [[ -z "$sync_pid" ]] || wait "$sync_pid" 2>/dev/null || true
  [[ -z "$sync_output" ]] || rm -f "$sync_output"
  [[ -z "$jar" ]] || rm -f "$jar"
  [[ -z "$package_temp" ]] || rm -rf "$package_temp"
  if [[ -n "$bind_dir" ]]; then
    docker run --rm --platform "$platform" --user 0 --mount "type=bind,src=$bind_dir,dst=/probe" "$image" \
      sh -c "chown $(id -u):$(id -g) /probe && chmod 0700 /probe" >/dev/null 2>&1 || true
    rmdir "$bind_dir" || true
  fi
}
trap cleanup EXIT

fail() {
  echo "FEHLER: $*" >&2
  for container in "$first" "$second" "$recovery" "$unwritable" "$invalid_port" "$accounts" "$package_probe" "$legacy" "$smtp"; do
    docker inspect -f '{{.Name}}: {{.State.Status}}, Exit {{.State.ExitCode}}, Health {{json .State.Health}}' "$container" 2>/dev/null || true
    docker logs "$container" 2>/dev/null || true
  done
  exit 1
}
healthy() {
  local container=$1 deadline=$((SECONDS + health_wait)) state
  while (( SECONDS < deadline )); do
    state=$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container")
    [[ "$state" == 'running healthy' ]] && return 0
    [[ "$state" == exited* || "$state" == dead* ]] && fail "$container wurde beendet"
    sleep 1
  done
  fail "$container nicht innerhalb von $health_wait s healthy"
}
rejected() {
  local container=$1 message=$2 deadline=$((SECONDS + 30)) state
  while (( SECONDS < deadline )); do
    state=$(docker inspect -f '{{.State.Status}}' "$container")
    if [[ "$state" == 'exited' ]]; then
      [[ $(docker inspect -f '{{.State.ExitCode}}' "$container") != 0 ]] || fail "$container endete mit Exit 0"
      docker logs "$container" 2>&1 | grep -Fq "$message" || fail "Fehlende Meldung: $message"
      return 0
    fi
    sleep 1
  done
  fail "$container wurde nicht abgewiesen"
}

[[ $(docker run --rm --platform "$platform" "$image" id -u) == 1000 ]] || fail 'Benutzer ist nicht UID 1000'
[[ $(docker run --rm --platform "$platform" "$image" id -un) == node ]] || fail 'Benutzer ist nicht node'
echo '(a) OK: node, UID 1000'
# (a2) Security-Check Durchgang 3: Das Image ist öffentlich; Doku, Tests, Skripte und Spiegel-Listen gehören nicht hinein.
docker run --rm --platform "$platform" "$image" node -e "const fs=require('node:fs'); const bad=['docs','tests','e2e','scripts','mirror','site','AGENTS.md','README.md'].filter(p=>fs.existsSync('/app/'+p)); if (bad.length) { console.error(bad.join(', ')); process.exit(1); }" || fail 'Nicht für die Laufzeit bestimmte Dateien im Image'
# Dazu dieselben Listen wie der öffentliche Spiegel über den ganzen Baum unter /app außer node_modules (scripts/mirror-check.ts image). Nur im
# öffentlichen Spiegel (MIRROR_SOURCE) fehlen Prüfer und Listen; jeder andere Checkout ohne Listen ist rot (imageListCheck).
list_mode=$(node --input-type=module -e "import('./scripts/prune-standalone.mjs').then(m => console.log(m.imageListCheck('.')))") || fail 'Image-Prüfung mit den Spiegel-Listen nicht möglich'
if [[ $list_mode == lists ]]; then
  sealed_hash=$(sha256sum modules/games/pokemon/mapping/sealed-tcgplayer.jsonl | cut -d' ' -f1) || fail 'Private Sealed-Zuordnung fehlt'
  for mapping_kind in worker import; do
    sealed_image_hash=$(docker run --rm --platform "$platform" "$image" node -e "const fs=require('node:fs'),crypto=require('node:crypto'); console.log(crypto.createHash('sha256').update(fs.readFileSync('/app/dist/$mapping_kind/mapping/sealed-tcgplayer.jsonl')).digest('hex'))") || fail 'Private Sealed-Zuordnung fehlt im Image'
    [ "$sealed_hash" = "$sealed_image_hash" ] || fail 'Private Sealed-Zuordnung im Image weicht ab'
  done
  expected_map=$(node --input-type=module -e "import('./scripts/copy-id-map.mjs').then(async m => console.log(await m.privateIdMapHash('modules/importers/pkmn-studio/id-map.jsonl.gz')))") || fail 'Echte private PKMN-Zuordnung fehlt im Checkout'
  actual_map=$(docker run --rm --platform "$platform" "$image" node -e "const fs=require('node:fs'),crypto=require('node:crypto'); console.log(crypto.createHash('sha256').update(fs.readFileSync('/app/dist/import/id-map.jsonl.gz')).digest('hex'))") || fail 'Private PKMN-Zuordnung fehlt im Image'
  [[ "$actual_map" == "$expected_map" ]] || fail 'Private PKMN-Zuordnung im Image weicht von der echten Datei ab'
  image_tree=$(mktemp -d)
  docker run --rm --platform "$platform" "$image" tar -C /app --exclude=./node_modules -cf - . | tar -x -C "$image_tree" || { rm -rf "$image_tree"; fail 'Image-Baum nicht lesbar'; }
  pnpm exec tsx scripts/mirror-check.ts image "$image_tree" || { rm -rf "$image_tree"; fail 'Image-Baum verstößt gegen die Spiegel-Listen'; }
  rm -rf "$image_tree"
  echo '(a2) OK: keine Doku, Tests, Skripte oder Spiegel-Listen im Image; Baum unter /app hält die Spiegel-Listen ein'
else
  docker run --rm --platform "$platform" "$image" node -e "const fs=require('node:fs'); if (['/app/dist/import/id-map.jsonl.gz','/app/modules/importers/pkmn-studio/id-map.jsonl.gz','/app/dist/import/mapping/sealed-tcgplayer.jsonl','/app/dist/worker/mapping/sealed-tcgplayer.jsonl','/app/modules/games/pokemon/mapping/sealed-tcgplayer.jsonl'].some(p=>fs.existsSync(p))) process.exit(1)" || fail 'Private PKMN-Zuordnung im öffentlichen Image'
  docker run --rm --platform "$platform" "$image" node -e "const fs=require('node:fs'); if (fs.readdirSync('/app/catalog/package').some(p=>p!=='.gitkeep')) process.exit(1)" || fail 'Eingebettetes Paket im öffentlichen Image'
  echo '(a2) OK: keine Doku, Tests, Skripte oder Spiegel-Listen im Image; Spiegel-Baum (MIRROR_SOURCE), Prüfung mit den Spiegel-Listen entfällt'
fi
docker volume create "$volume" >/dev/null
docker run -d --platform "$platform" "${health_args[@]}" --name "$first" -p 127.0.0.1::3000 -v "$volume:/data" "$image" >/dev/null
healthy "$first"
echo '(b) OK: frisches Volume healthy'
port=$(docker inspect -f '{{(index (index .NetworkSettings.Ports "3000/tcp") 0).HostPort}}' "$first")
response=$(curl --fail --silent --show-error "http://127.0.0.1:$port/api/health")
[[ "$response" == *'"status":"ok"'* && "$response" == *'"db":"ok"'* ]] || fail 'Health-Antwort ungültig'
echo "(c) OK: HTTP 200 $response"
docker restart "$first" >/dev/null
healthy "$first"
echo '(d) OK: Neustart healthy'
docker run -d --platform "$platform" "${health_args[@]}" --name "$second" -v "$volume:/data" "$image" >/dev/null
rejected "$second" 'bereits von einer anderen Packbinder-Instanz verwendet'
echo '(e) OK: zweite Instanz abgewiesen'
docker kill -s KILL "$first" >/dev/null
docker run -d --platform "$platform" "${health_args[@]}" --name "$recovery" -v "$volume:/data" "$image" >/dev/null
healthy "$recovery"
echo '(f) OK: nach SIGKILL neue Instanz healthy'
bind_dir=$(mktemp -d)
docker run --rm --platform "$platform" --user 0 --mount "type=bind,src=$bind_dir,dst=/probe" "$image" \
  sh -c 'chown 0:0 /probe && chmod 0500 /probe'
docker run -d --platform "$platform" "${health_args[@]}" --name "$unwritable" --mount "type=bind,src=$bind_dir,dst=/data" "$image" >/dev/null
rejected "$unwritable" '/data nicht beschreibbar'
echo '(g) OK: root gehörendes Volume mit Modus 0500 abgewiesen'
for value in abc 0 8080abc; do
  docker run -d --platform "$platform" "${health_args[@]}" --name "$invalid_port" -e "PORT=$value" "$image" >/dev/null
  rejected "$invalid_port" 'PORT: erlaubt sind'
  docker rm -f "$invalid_port" >/dev/null
done
echo '(h) OK: PORT=abc, PORT=0 und PORT=8080abc abgewiesen'
# Recovery is already proven. Avoid competing periodic healthcheck processes during
# the independent account/worker scenarios, especially under arm64 emulation.
docker stop "$recovery" >/dev/null
docker volume create "$accounts_volume" >/dev/null
docker run -d --platform "$platform" "${health_args[@]}" --name "$accounts" -e CATALOG_UPDATE=false -e CATALOG_URL=off -e PACKBINDER_TEST_MODULES=1 -e PACKBINDER_TEST_SLOW_REPEAT=1 -p 127.0.0.1::3000 -v "$accounts_volume:/data" "$image" >/dev/null
healthy "$accounts"
port=$(docker inspect -f '{{(index (index .NetworkSettings.Ports "3000/tcp") 0).HostPort}}' "$accounts")
jar=$(mktemp)
# Zufälliges Passwort je Lauf, kein Literal im Repo.
TEST_PASSWORD=$(head -c 18 /dev/urandom | base64 | tr -d '/+=')
# Einrichtungscode (Spec Erster Start §2): Logzeile beim Start, öffentliche Registrierung auf leerer Instanz nur mit Kopfzeile.
# Logs erst in eine Variable: `docker logs | grep -q` kann unter pipefail am SIGPIPE scheitern.
start_log=$(docker logs "$accounts" 2>&1)
grep -qE '^Packbinder: Einrichtungscode für das erste Konto: [A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4} \(auch in /data/setup-code\)$' <<< "$start_log" || fail 'Logzeile mit dem Einrichtungscode fehlt'
setup_code=$(docker exec "$accounts" cat /data/setup-code)
sign_up() {
  curl --silent --show-error --output /dev/null --write-out '%{http_code}' -c "$jar" \
    -H 'Content-Type: application/json' -H 'Origin: http://localhost:3000' -H "X-Setup-Code: $setup_code" \
    -d "{\"email\":\"$1\",\"password\":\"$TEST_PASSWORD\",\"name\":\"Smoke\",\"country\":\"DE\"}" \
    "http://127.0.0.1:$port/api/auth/sign-up/email"
}
session_role() {
  curl --fail --silent --show-error -b "$jar" "http://127.0.0.1:$port/api/auth/get-session"
}
without_code=$(curl --silent --show-error --write-out ' %{http_code}' -H 'Content-Type: application/json' -H 'Origin: http://localhost:3000' \
  -d "{\"email\":\"admin@example.test\",\"password\":\"$TEST_PASSWORD\",\"name\":\"Smoke\",\"country\":\"DE\"}" \
  "http://127.0.0.1:$port/api/auth/sign-up/email")
[[ "$without_code" == *'SETUP_CODE_INVALID'*' 403' ]] || fail "erste Registrierung ohne Einrichtungscode nicht mit 403 SETUP_CODE_INVALID abgewiesen: $without_code"
[[ $(sign_up admin@example.test) == 200 ]] || fail 'erste Registrierung nicht 200'
[[ $(session_role) == *'"role":"admin"'* ]] || fail 'erstes Konto ist nicht Admin'
docker exec "$accounts" test ! -e /data/setup-code || fail 'Einrichtungscode nach dem ersten Konto noch vorhanden'
refused=$(curl --silent --show-error --write-out ' %{http_code}' -H 'Content-Type: application/json' -H 'Origin: http://localhost:3000' \
  -d "{\"email\":\"user@example.test\",\"password\":\"$TEST_PASSWORD\",\"name\":\"Smoke\",\"country\":\"DE\"}" \
  "http://127.0.0.1:$port/api/auth/sign-up/email")
[[ "$refused" == *'REGISTRATION_CLOSED'*' 403' ]] || fail "zweite Registrierung nicht mit 403 REGISTRATION_CLOSED abgewiesen: $refused"
docker restart "$accounts" >/dev/null
healthy "$accounts"
# Docker vergibt den freien Host-Port beim Neustart neu.
port=$(docker inspect -f '{{(index (index .NetworkSettings.Ports "3000/tcp") 0).HostPort}}' "$accounts")
[[ $(session_role) == *'"role":"admin"'* ]] || fail 'Sitzungs-Cookie gilt nach dem Neustart nicht mehr'
restart_log=$(docker logs "$accounts" 2>&1)
[[ $(grep -c '^Packbinder: Einrichtungscode' <<< "$restart_log") == 1 ]] || fail 'Logzeile mit dem Einrichtungscode nach dem ersten Konto erneut'
echo '(i) OK: Einrichtungscode im Log, ohne Code 403, erstes Konto Admin, Datei danach weg, zweite Registrierung 403 REGISTRATION_CLOSED, Cookie gilt nach Neustart'
# Synthetic fixture setup; the sync request itself must authenticate as the administrator.
docker exec "$accounts" node -e "const Db=require('better-sqlite3'); const db=new Db('/data/packbinder.sqlite'); db.prepare('UPDATE catalog_game SET enabled=1 WHERE id=?').run('demo-game'); db.close();"
# Kontokennung wie formScope (HMAC über die Nutzer-ID); das Geheimnis bleibt im Container, heraus kommt nur die Kennung.
admin_id=$(session_role | node -e 'console.log(JSON.parse(require("node:fs").readFileSync(0, "utf8")).user.id)')
scope=$(docker exec "$accounts" node -e "const s=process.env.BETTER_AUTH_SECRET||require('node:fs').readFileSync('/data/auth-secret','utf8').trim(); console.log(require('node:crypto').createHmac('sha256',s).update('form-scope:'+process.argv[1]).digest('hex').slice(0,32))" "$admin_id")
sync_catalog() {
  curl --silent --show-error --max-time 40 -b "$jar" -H 'Content-Type: application/json' -H 'Origin: http://localhost:3000' \
    -H "X-Packbinder-Scope: $scope" -d '{"gameId":"demo-game"}' "http://127.0.0.1:$port/api/admin/catalog/sync"
}
response=$(sync_catalog)
node -e 'const fs=require("node:fs"); const r=JSON.parse(fs.readFileSync(0,"utf8")); if (!(r.result?.items?.inserted>0)) process.exit(1);' <<< "$response" || fail 'Worker-Abgleich ohne aufgenommene Karte'
sync_output=$(mktemp)
sync_catalog >"$sync_output" 2>&1 &
sync_pid=$!
for attempt in {1..50}; do
  running=$(docker exec "$accounts" node -e "const Db=require('better-sqlite3'); const db=new Db('/data/packbinder.sqlite'); console.log(db.prepare('SELECT count(*) AS n FROM job_run WHERE status = ?').get('running').n); db.close();")
  [[ "$running" == 1 ]] && break
  sleep 0.1
done
[[ "$running" == 1 ]] || fail 'zweiter Abgleich läuft nicht'
started=$SECONDS
docker stop --time 34 "$accounts" >/dev/null
(( SECONDS - started < 35 )) || fail 'Stopp mit Worker dauerte mindestens 35 Sekunden'
[[ $(docker inspect -f '{{.State.ExitCode}}' "$accounts") == 0 ]] || fail 'Container wurde beim Worker-Stopp getötet'
wait "$sync_pid" || true
sync_pid=''
docker start "$accounts" >/dev/null
healthy "$accounts"
echo '(j) OK: Admin-Abgleich mit gebautem Worker, kontrollierter Stopp während Abgleich, Neustart healthy'
# (k) The empty package directory and production trust keys must be in every image.
docker stop "$accounts" >/dev/null
docker run --rm --platform "$platform" "$image" node -e "const fs=require('node:fs'); if (!fs.statSync('/app/catalog/package').isDirectory() || !fs.readdirSync('/app/catalog/keys').some(f=>f.endsWith('.pub'))) process.exit(1);" || fail 'Paketordner oder Vertrauensschlüssel fehlen im Image'
package_temp=$(mktemp -d)
chmod 0755 "$package_temp"
mkdir -p "$package_temp/register/registry"
# All source records come from tests/contract/fixtures/ok-full; never a real source.
PACKBINDER_TEST_MODULES=1 pnpm catalog:package build --games demo-game --data "$package_temp/register" --work "$package_temp/work" --out "$package_temp/out" >/dev/null
PACKBINDER_TEST_MODULES=1 pnpm catalog:package apply-register --data "$package_temp/register" --out "$package_temp/out" >/dev/null
package_version=$(node -p "require(process.argv[1]).version" "$package_temp/out/build.json")
PACKBINDER_TEST_MODULES=1 pnpm catalog:package seal --out "$package_temp/out" --version "$package_version" --data-commit synthetic-smoke --key-file tests/fixtures/catalog-keys/test.key >/dev/null
PACKBINDER_TEST_MODULES=1 pnpm catalog:package verify --dir "$package_temp/out/package" --keys tests/fixtures/catalog-keys/trusted >/dev/null
for package_mode in on off; do
  probe_volume="$package_volume"
  [[ "$package_mode" == on ]] || probe_volume="$package_off_volume"
  docker volume create "$probe_volume" >/dev/null
  docker run -d --platform "$platform" "${health_args[@]}" --network none --name "$package_probe" \
    -e CATALOG_UPDATE=false -e CATALOG_URL=off -e "CATALOG_PACKAGE=$package_mode" -e PACKBINDER_TEST_MODULES=1 \
    -e CATALOG_PACKAGE_DIR=/probe-package -e CATALOG_PUBLIC_KEYS=/probe-keys \
    -v "$probe_volume:/data" --mount "type=bind,src=$package_temp/out/package,dst=/probe-package,readonly" \
    --mount "type=bind,src=$(pwd)/tests/fixtures/catalog-keys/trusted,dst=/probe-keys,readonly" "$image" >/dev/null
  healthy "$package_probe"
  # HTTP remains inside the network-less container. The database write only enables
  # the synthetic game, as in (j); startup then exercises the package-only path.
  docker exec -i -e TEST_PASSWORD="$TEST_PASSWORD" -e "PACKAGE_MODE=$package_mode" "$package_probe" node --input-type=module <<'JS' || fail 'Offline-Paketprobe fehlgeschlagen'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
const base = 'http://localhost:3000';
const setupCode = readFileSync('/data/setup-code', 'utf8').trim();
const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, 'x-setup-code': setupCode }, body: JSON.stringify({ email: 'package@example.test', password: process.env.TEST_PASSWORD, name: 'Package smoke', country: 'DE' }) });
assert.equal(signup.status, 200);
const cookie = signup.headers.getSetCookie().map(v => v.split(';')[0]).join('; ');
const session = await fetch(`${base}/api/auth/get-session`, { headers: { cookie } });
assert.equal((await session.json()).user.role, 'admin');
const db = new Database('/data/packbinder.sqlite');
db.prepare('UPDATE catalog_game SET enabled=1 WHERE id=?').run('demo-game');
db.close();
JS
  docker restart "$package_probe" >/dev/null
  healthy "$package_probe"
  # Startup with CATALOG_UPDATE=false imports the package without a source sync.
  docker exec -i -e TEST_PASSWORD="$TEST_PASSWORD" -e "PACKAGE_MODE=$package_mode" "$package_probe" node --input-type=module <<'JS' || fail 'Paket nach Offline-Neustart nicht eingelesen'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { setTimeout } from 'node:timers/promises';
import Database from 'better-sqlite3';
const db = new Database('/data/packbinder.sqlite');
if (process.env.PACKAGE_MODE === 'on') {
  for (let n = 0; n < 600; n++) {
    if (db.prepare('SELECT status FROM catalog_package_state WHERE game_id=?').get('demo-game')?.status === 'complete') break;
    await setTimeout(200);
  }
}
const rows = gunzipSync(readFileSync('/probe-package/demo-game.jsonl.gz')).toString().trim().split('\n').map(v => JSON.parse(v));
assert.ok(rows.some(r => r.kind === 'set') && rows.some(r => r.kind === 'card'));
const states = db.prepare('SELECT * FROM catalog_package_state').all();
if (process.env.PACKAGE_MODE === 'on') {
  assert.ok(states.some(s => s.game_id === 'demo-game' && s.status === 'complete'));
  for (const row of rows) assert.ok(db.prepare(`SELECT id FROM ${row.kind === 'set' ? 'catalog_set' : 'catalog_item'} WHERE id=?`).get(row.id), row.id);
  assert.deepEqual(new Set(db.prepare('SELECT id FROM catalog_item WHERE game_id=?').all('demo-game').map(r => r.id)), new Set(rows.filter(r => r.kind !== 'set').map(r => r.id)));
} else {
  assert.equal(states.length, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM catalog_item').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM catalog_set').get().n, 0);
  const base = 'http://localhost:3000';
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ email: 'package@example.test', password: process.env.TEST_PASSWORD }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().map(v => v.split(';')[0]).join('; ');
  const secret = process.env.BETTER_AUTH_SECRET || readFileSync('/data/auth-secret', 'utf8').trim();
  const scope = createHmac('sha256', secret).update(`form-scope:${(await login.json()).user.id}`).digest('hex').slice(0, 32);
  const sync = await fetch(`${base}/api/admin/catalog/sync`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: base, 'x-packbinder-scope': scope }, body: JSON.stringify({ gameId: 'demo-game' }) });
  assert.equal(sync.status, 200, await sync.text());
  const ids = db.prepare('SELECT id FROM catalog_item WHERE game_id=?').all('demo-game');
  assert.ok(ids.length > 0 && ids.every(r => r.id.startsWith('l_')));
  assert.equal(db.prepare('SELECT count(*) AS n FROM catalog_package_key').get().n, 0);
}
db.close();
JS
  docker rm -f "$package_probe" >/dev/null
done
# If a real package is bundled, use the production verifier in the built worker.
# No selected games means complete validation without importing catalog rows.
docker run --rm -i --platform "$platform" --network none "$image" node --input-type=module <<'JS' || fail 'Mitgeliefertes Paket ungültig'
import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import assert from 'node:assert/strict';
if (existsSync('/app/catalog/package/manifest.json')) {
  let result;
  const worker = new Worker(new URL('./dist/worker/catalog-worker.mjs', 'file:///app/'), { execArgv: [], workerData: { task: 'package', dataDir: '/data', dir: '/app/catalog/package', keysDir: '/app/catalog/keys', games: [] } });
  worker.on('message', message => { result = message; });
  worker.on('exit', code => { assert.equal(code, 0); assert.ok(result?.result?.version, JSON.stringify(result)); console.log('Mitgeliefertes Paket geprüft'); });
} else console.log('Kein mitgeliefertes Paket (Startfall)');
JS
echo '(k) OK: versiegeltes Test-Paket ohne Netz mit Paket-IDs; CATALOG_PACKAGE=off mit lokalen IDs; Image-Paket geprüft, falls vorhanden'
# (l) Spec §12 Punkt 1: an older database (synthetic M2 fixture with one account) on a fresh volume
# migrates on start, keeps its account and stays healthy across a restart.
docker volume create "$legacy_volume" >/dev/null
docker run --rm -i --platform "$platform" -v "$legacy_volume:/data" "$image" sh -c 'cat > /data/packbinder.sqlite' < tests/fixtures/db/after-0002.sqlite
# The fixture account has no credential row; the start would remove it as a half sign-up (src/core/auth/recovery.ts).
# A real older account always has one, so the copy gets a synthetic credential (unusable password) before the start.
docker run --rm --platform "$platform" -v "$legacy_volume:/data" "$image" node -e "const Db=require('better-sqlite3'); const db=new Db('/data/packbinder.sqlite'); db.prepare('INSERT INTO account (id, account_id, provider_id, user_id, password, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run('fixture-credential', 'fixture', 'credential', 'fixture', 'synthetic-unusable', Date.now()); db.close();"
docker run -d --platform "$platform" "${health_args[@]}" --name "$legacy" -e CATALOG_UPDATE=false -e CATALOG_URL=off -v "$legacy_volume:/data" "$image" >/dev/null
healthy "$legacy"
docker restart "$legacy" >/dev/null
healthy "$legacy"
docker exec -i "$legacy" node --input-type=module <<'JS' || fail 'Ältere Datenbank nicht vollständig migriert'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
const journal = JSON.parse(readFileSync('/app/drizzle/meta/_journal.json', 'utf8')).entries;
const db = new Database('/data/packbinder.sqlite', { readonly: true });
assert.equal(db.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get().n, journal.length);
assert.equal(db.prepare('SELECT count(*) AS n FROM user JOIN account ON account.user_id = user.id WHERE user.email = ? AND user.role = ?').get('fixture@example.test', 'admin').n, 1);
assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
db.close();
JS
docker rm -f "$legacy" >/dev/null
echo '(l) OK: ältere Datenbank (after-0002) migriert beim Start, Konto erhalten, nach Neustart healthy'
# (m) Spec SMTP §4 Abnahme 4: SMTP_URL auf einen nicht erreichbaren Host (ohne Netz) hält den Start nicht auf, /api/health bleibt ok,
# und die Zugangsdaten stehen nie im Log. Das Passwort (oben) ist je Lauf erzeugt; `.invalid` löst nie auf.
docker run -d --platform "$platform" "${health_args[@]}" --network none --name "$smtp" -e CATALOG_UPDATE=false -e CATALOG_URL=off \
  -e "SMTP_URL=smtp://smoke-relay:$smtp_pass@smtp.invalid:587" -e 'MAIL_FROM=Packbinder <noreply@example.test>' "$image" >/dev/null
healthy "$smtp"
docker exec "$smtp" node -e "fetch('http://127.0.0.1:3000/api/health').then(async r => { const body = await r.json(); process.exit(r.status === 200 && body.status === 'ok' ? 0 : 1); }, () => process.exit(1))" \
  || fail '/api/health mit SMTP_URL nicht ok'
if docker logs "$smtp" 2>&1 | grep -Eq "smoke-relay|$smtp_pass"; then fail 'Zugangsdaten aus SMTP_URL im Log'; fi
docker rm -f "$smtp" >/dev/null
echo '(m) OK: SMTP_URL auf nicht erreichbaren Host ohne Netz, Start healthy, /api/health ok, keine Zugangsdaten im Log'
echo "Rauchtest bestanden: $image ($platform)"
