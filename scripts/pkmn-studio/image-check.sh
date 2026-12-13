#!/usr/bin/env bash
# Abnahme Plan Umzug U3, Plan Öffnen B2 und Nachtrag Abgleich K2: Konto-Import, Liste „Zu klären“ und Ersetzen im gebauten Image gegen
# ein Test-Volume bei gestoppter App, synthetischer Export (mit Öffnung; die Karten kennt die Zuordnungsdatei nicht → Liste).
# Aufruf: flock /tmp/packbinder-schwer.lock scripts/pkmn-studio/image-check.sh packbinder:<tag>
# Der Arbeitsordner muss für UID 1000 (node im Image) beschreibbar sein (Standard unter ~/.cache).
set -euo pipefail
img=${1:-packbinder:pkmn-umzug}; vol=pb-umzug-abnahme; app=pb-umzug-abnahme-app; dir=${PB_CHECK_DIR:-$HOME/.cache}/pb-umzug-abnahme
cleanup() { docker rm -f "$app" >/dev/null 2>&1 || true; docker volume rm -f "$vol" >/dev/null 2>&1 || true; rm -rf "$dir"; }
trap cleanup EXIT
cleanup; docker volume create "$vol" >/dev/null; mkdir -p "$dir"; chmod 700 "$dir"
cat > "$dir/daten.json" <<'JSON'
{"kopf":{"format":"pkmn.studio-datenexport/1","abgeschnitten":false},"daten":{"portfolios":[{"id":1,"name":"Synthetic folder"}],
"cards":[{"id":1,"name":"Synthetic card","tcg_card_id":"synthetic-0","status":"active","quantity":3,"portfolio_id":1},{"id":2,"name":"Synthetic sold","tcg_card_id":"synthetic-1","status":"sold","quantity":1,"portfolio_id":1}],
"products":[{"id":3,"name":"Synthetic box","type":"ETB","purchase_price":40,"shipping_cost":4.9,"purchase_date":"2025-01-01","quantity":2,"catalog_product_id":null,"status":"active","language":"DE","game":"pokemon","portfolio_id":1},
{"id":4,"name":"Synthetic opened","type":"Display","purchase_price":100,"purchase_date":"2025-01-01","quantity":1,"catalog_product_id":null,"status":"opened","language":"DE","game":"pokemon","portfolio_id":1}],"watchlist":[{}]}}
JSON
healthy() { for _ in $(seq 1 120); do [[ $(docker inspect -f '{{.State.Health.Status}}' "$app") == healthy ]] && return; sleep 1; done; echo "nicht healthy"; exit 1; }
docker run -d --name "$app" -e CATALOG_UPDATE=false -p 127.0.0.1::3000 -v "$vol:/data" "$img" >/dev/null
healthy; port=$(docker inspect -f '{{(index (index .NetworkSettings.Ports "3000/tcp") 0).HostPort}}' "$app")
pw=$(head -c 18 /dev/urandom | base64 | tr -d '/+=')
setup_code=$(docker exec "$app" cat /data/setup-code)
code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -H 'Origin: http://localhost:3000' -H "X-Setup-Code: $setup_code" \
  -d "{\"email\":\"umzug@example.test\",\"password\":\"$pw\",\"name\":\"Synthetic\",\"country\":\"DE\"}" "http://127.0.0.1:$port/api/auth/sign-up/email")
[[ $code == 200 ]] || { echo "Registrierung $code"; exit 1; }
run() { docker run --rm -v "$vol:/data" -v "$dir:/import" "$img" node dist/import/pkmn-studio.mjs --from /import/daten.json --to umzug@example.test "$@"; }
set +e
out=$(run --dry-run); rc=$?; echo "== App läuft: exit $rc"; echo "$out" | head -3
[[ $rc == 2 ]] || exit 1
docker stop "$app" >/dev/null
out=$(run --dry-run); rc=$?; echo "== Probelauf: exit $rc"; echo "$out"
[[ $rc == 0 ]] || exit 1
# Eine Verlustdatei gibt es nicht mehr: `--losses` ist `usage`, es entsteht keine Datei.
out=$(run --dry-run --losses /import/verluste.csv); rc=$?; echo "== --losses: exit $rc $(echo "$out" | grep -m1 '"status"')"
[[ $rc == 1 && ! -e "$dir/verluste.csv" ]] || exit 1
out=$(run); rc=$?; echo "== Import: exit $rc"; echo "$out" | grep -E '"status"|"entries"|"pieces"' | head -6
[[ $rc == 0 ]] || exit 1
out=$(run); rc=$?; echo "== Zweiter Lauf: exit $rc"; echo "$out" | grep '"status"'
sql() { docker run --rm -v "$vol:/data" "$img" node -e "const D=require('better-sqlite3'); const db=new D('/data/packbinder.sqlite'); $1"; }
pending=$(sql "console.log(db.prepare('select count(*) n from import_pending').get().n)"); echo "== Liste „Zu klären“: $pending Zeilen"
[[ $pending -gt 0 ]] || exit 1
expect_run() { want=$1; label=$2; shift 2; out=$(run "$@"); rc=$?; echo "== $label: exit $rc $(echo "$out" | grep -m1 '"status"')"; [[ $rc == "$want" ]] || { echo "$out"; exit 1; }; }
expect_run 0 "Ersetzen, Probelauf" --replace-import --dry-run
expect_run 0 "Ersetzen" --replace-import
[[ $(sql "console.log(db.prepare('select count(*) n from import_pending').get().n)") == "$pending" ]] || { echo "Liste nach dem Ersetzen anders"; exit 1; }
# Verwerfen einer Zeile ist eine Abweichung vom Manifest: Ersetzen bricht ohne Änderung ab.
sql "db.prepare('delete from import_pending where rowid = (select min(rowid) from import_pending)').run()"
expect_run 1 "Ersetzen nach Verwerfen" --replace-import
sql "db.prepare(\"update collection_entry set note = 'Synthetic change', updated_at = 'x' where rowid = (select min(rowid) from collection_entry)\").run()"
expect_run 1 "Ersetzen nach Änderung" --replace-import
# Stand eines Imports vor dem Manifest nachstellen: ohne Manifest, alle Posten aktiv und seit der Anlage unverändert.
sql "db.prepare(\"update collection_entry set updated_at = created_at, status = 'active', status_at = null\").run(); db.prepare('update account_state set import_manifest = null').run(); db.prepare('delete from import_pending').run()"
counts=$(sql "console.log(['collection_entry','collection_folder','own_product'].map(t => db.prepare('select count(*) n from ' + t).get().n).join('/'))")
expect_run 1 "Einmaliger Weg, falsche Zahlen" --replace-import --legacy-unchanged --expect 2850/1/11
expect_run 0 "Einmaliger Weg ($counts)" --replace-import --legacy-unchanged --expect "$counts"
set -e
docker run --rm -v "$vol:/data" "$img" node -e "const D=require('better-sqlite3'); const db=new D('/data/packbinder.sqlite',{readonly:true}); console.log(JSON.stringify({entries: db.prepare('select count(*) n, sum(quantity) s from collection_entry').get(), status: db.prepare('select status, count(*) n from collection_entry group by status').all(), manifest: db.prepare('select import_manifest is not null m from account_state').get().m, held: db.prepare('select count(*) n from own_product where review_held_at is not null').get().n, pending: db.prepare('select reason, count(*) n from import_pending group by reason').all(), marker: db.prepare('select substr(restored_export_id,1,12) m from account_state').get(), folders: db.prepare('select count(*) n from collection_folder').get().n}))"
docker start "$app" >/dev/null; healthy; echo "== App nach dem Import healthy"
