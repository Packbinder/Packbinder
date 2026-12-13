#!/usr/bin/env bash
# Abnahme Spec Bestellungen §4 (Plan P1/P3): Befehl `import:pending` im gebauten Image gegen ein Test-Volume bei gestoppter App, mit
# erfundener Bestelldatei. Aufruf: flock /tmp/packbinder-schwer.lock scripts/pending/image-check.sh packbinder:<tag>
# Der Arbeitsordner muss für UID 1000 (node im Image) lesbar sein (Standard unter ~/.cache).
set -euo pipefail
img=${1:-packbinder:dev}; vol=pb-pending-abnahme; app=pb-pending-abnahme-app; dir=${PB_CHECK_DIR:-$HOME/.cache}/pb-pending-abnahme
cleanup() { docker rm -f "$app" >/dev/null 2>&1 || true; docker volume rm -f "$vol" >/dev/null 2>&1 || true; rm -rf "$dir"; }
trap cleanup EXIT
cleanup; docker volume create "$vol" >/dev/null; mkdir -p "$dir"; chmod 755 "$dir"
k=synthetic-order
cat > "$dir/bestellungen.json" <<JSON
{"format":"packbinder-pending-orders","version":1,"lines":[
{"key":"${k}-1","kind":"card","gameId":"pokemon","name":"Erfundene Karte","setName":"Erfundenes Set","number":"7","language":"de","quantity":2,"purchaseMinor":349,"purchaseCurrency":"EUR","purchaseDate":"2026-03-10","shop":"Erfundener Shop","orderNumber":"A-1001","position":1,"note":"Variante unbekannt"},
{"key":"${k}-2","kind":"sealed","gameId":"pokemon","name":"Erfundene Box","category":"booster","language":"de","quantity":1,"purchaseMinor":null,"purchaseCurrency":"EUR","purchaseDate":"2026-03-10","shop":"Erfundener Shop","orderNumber":"A-1001","position":2}]}
JSON
printf '{"format":"packbinder-pending-orders","version":1,"lines":[{"key":"%s-3","kind":"card","gameId":"pokemon","name":"Erfundene Karte","quantity":0}]}' "$k" > "$dir/ungueltig.json"
chmod 644 "$dir"/*.json
healthy() { for _ in $(seq 1 120); do [[ $(docker inspect -f '{{.State.Health.Status}}' "$app") == healthy ]] && return; sleep 1; done; echo "nicht healthy"; exit 1; }
docker run -d --name "$app" -e CATALOG_UPDATE=false -p 127.0.0.1::3000 -v "$vol:/data" "$img" >/dev/null
healthy; port=$(docker inspect -f '{{(index (index .NetworkSettings.Ports "3000/tcp") 0).HostPort}}' "$app")
pw=$(head -c 18 /dev/urandom | base64 | tr -d '/+=')
setup_code=$(docker exec "$app" cat /data/setup-code)
code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -H 'Origin: http://localhost:3000' -H "X-Setup-Code: $setup_code" \
  -d "{\"email\":\"bestellung@example.test\",\"password\":\"$pw\",\"name\":\"Synthetic\",\"country\":\"DE\"}" "http://127.0.0.1:$port/api/auth/sign-up/email")
[[ $code == 200 ]] || { echo "Registrierung $code"; exit 1; }
run() { file=$1; shift; docker run --rm -v "$vol:/data" -v "$dir:/import:ro" "$img" node dist/import/pending.mjs --to bestellung@example.test --file "/import/$file" "$@"; }
sql() { docker run --rm -v "$vol:/data" "$img" node -e "const D=require('better-sqlite3'); const db=new D('/data/packbinder.sqlite'); $1"; }
rows() { sql "console.log(db.prepare('select count(*) n from import_pending').get().n + '/' + db.prepare('select count(*) n from order_import_key').get().n)"; }
# Ausgabe nur Anzahlen: kein Name, Shop, keine Bestellnummer, Adresse oder Kennung.
expect_run() { want=$1; label=$2; shift 2; out=$(run "$@"); rc=$?; echo "== $label: exit $rc $(echo "$out" | tr -d '\n ' )"
  [[ $rc == "$want" ]] || exit 1
  if echo "$out" | grep -qE "Erfundene|A-1001|bestellung@|$k"; then echo "Inhalt in der Ausgabe"; exit 1; fi; }
set +e
expect_run 2 "App läuft" bestellungen.json --dry-run
docker stop "$app" >/dev/null
expect_run 1 "Spiel ausgeschaltet" bestellungen.json --dry-run
echo "$out" | grep -q UNKNOWN_GAME || exit 1
# Synthetische Einrichtung: das Spiel einschalten, wie die Ersteinrichtung es täte.
sql "db.prepare(\"update catalog_game set enabled = 1 where id = 'pokemon'\").run()"
expect_run 1 "Ungültige Zeile" ungueltig.json
echo "$out" | grep -q '"field": "quantity"' || exit 1
expect_run 0 "Probelauf" bestellungen.json --dry-run
[[ $(rows) == 0/0 ]] || { echo "Probelauf hat geschrieben"; exit 1; }
expect_run 0 "Lauf" bestellungen.json
echo "$out" | grep -q '"new": 2' || exit 1
[[ $(rows) == 2/2 ]] || { echo "Lauf: $(rows)"; exit 1; }
expect_run 0 "Zweiter Lauf" bestellungen.json
echo "$out" | grep -q '"skippedKey": 2' || exit 1
[[ $(rows) == 2/2 ]] || { echo "Zweiter Lauf: $(rows)"; exit 1; }
set -e
sql "console.log(JSON.stringify(db.prepare('select reason, kind, count(*) n from import_pending group by reason, kind').all()))"
docker start "$app" >/dev/null; healthy; echo "== App nach dem Import healthy"
