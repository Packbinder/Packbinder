#!/usr/bin/env bash
# Abnahme Plan Umzug A1/A3: Archiv-Import im gebauten Image gegen ein Test-Volume bei gestoppter App, synthetisches Archiv
# über die synthetische Zuordnung (PACKBINDER_TEST_MODULES=1, Spiel demo-game, Quelle demo-source).
# Aufruf: flock /tmp/packbinder-schwer.lock scripts/price-archive/image-check.sh packbinder:<tag>
# Der Arbeitsordner muss für UID 1000 (node im Image) lesbar sein (Standard unter ~/.cache).
set -euo pipefail
img=${1:-packbinder:pkmn-umzug-2}; vol=pb-archiv-abnahme; app=pb-archiv-abnahme-app; dir=${PB_CHECK_DIR:-$HOME/.cache}/pb-archiv-abnahme
cleanup() { docker rm -f "$app" >/dev/null 2>&1 || true; docker volume rm -f "$vol" >/dev/null 2>&1 || true; rm -rf "$dir"; }
trap cleanup EXIT
cleanup; docker volume create "$vol" >/dev/null; mkdir -p "$dir"; chmod 755 "$dir"
{ echo 'id,item_id,item_type,price,currency,source,price_type,variant,snapshot_date,recorded_at,user_id'
  for d in 01 02 03 04 05; do
    echo "1$d,synthetic-a,catalog_card,1.$d,EUR,guide,fair,normal,2026-07-$d 06:00:00+00,2026-07-$d 06:00:01+00,"
    echo "2$d,synthetic-b,catalog_card,2.00,EUR,guide,fair,normal,2026-07-$d 06:00:00+00,2026-07-$d 06:00:01+00,"
    echo "3$d,synthetic-c,catalog_card,9.00,USD,other,fair,normal,2026-07-$d 06:00:00+00,2026-07-$d 06:00:01+00,"
  done; } | gzip > "$dir/archiv.csv.gz"; chmod 644 "$dir/archiv.csv.gz"
healthy() { for _ in $(seq 1 120); do [[ $(docker inspect -f '{{.State.Health.Status}}' "$app") == healthy ]] && return; sleep 1; done; echo "nicht healthy"; exit 1; }
docker run -d --name "$app" -e CATALOG_UPDATE=false -v "$vol:/data" "$img" >/dev/null
healthy
run() { docker run --rm -e PACKBINDER_TEST_MODULES=1 -v "$vol:/data" -v "$dir:/import:ro" "$img" node dist/import/price-archive.mjs --game demo-game --source demo-source --file /import/archiv.csv.gz "$@"; }
size() { docker run --rm -v "$vol:/data" "$img" node -e "const fs=require('fs'); let n=0; for (const s of ['','-wal','-shm']) { try { n+=fs.statSync('/data/prices/demo-game.sqlite'+s).size } catch {} } console.log(n)"; }
set +e
out=$(run --dry-run); rc=$?; echo "== App läuft: exit $rc"; echo "$out" | head -3
[[ $rc == 2 ]] || exit 1
docker stop "$app" >/dev/null
out=$(run --dry-run); rc=$?; echo "== Preise nicht umgezogen: exit $rc"; echo "$out" | grep '"status"'
[[ $rc == 1 ]] || exit 1
# Test-Volume ohne Preisabruf: der erste Abruf setzt diese Marke auf einer echten Instanz (Umzug aus price_point, Spec Preise §4.5).
docker run --rm -v "$vol:/data" "$img" node -e "const D=require('better-sqlite3'); const db=new D('/data/packbinder.sqlite'); db.prepare('INSERT OR REPLACE INTO instance_meta (key, value) VALUES (?, ?)').run('prices_migrated_at', new Date().toISOString()); db.close()"
echo "== Preisdatei vorher: $(size) Byte"
out=$(run --dry-run); rc=$?; echo "== Probelauf: exit $rc"; echo "$out"
[[ $rc == 0 ]] || exit 1
out=$(run); rc=$?; echo "== Import: exit $rc"; echo "$out" | grep -E '"status"|"points"|"days"|"changes"|"periods"'
[[ $rc == 0 ]] || exit 1
out=$(run); rc=$?; echo "== Zweiter Lauf: exit $rc"; echo "$out" | grep '"status"'
[[ $rc == 0 ]] || exit 1
# Echte Zuordnung pokemon/cardmarket im Bündel (Zuordnungsdatei aus dist/import/): erfundene IDs werden gezählt, nichts landet.
{ echo 'item_id,item_type,price,currency,source,price_type,variant,snapshot_date,recorded_at'
  echo 'zz-erfunden,catalog_card,1.00,EUR,cm_guide,fair,normal,2026-07-01 06:00:00+00,2026-07-01 06:00:01+00'
  echo '999999999,catalog,1.00,EUR,cm_guide,cardmarket,,2026-07-01 06:00:00+00,2026-07-01 06:00:01+00'
  echo 'zz-erfunden,catalog_card_usd,1.00,USD,ppt_usd,fair,normal,2026-07-01 06:00:00+00,2026-07-01 06:00:01+00'; } | gzip > "$dir/pkmn.csv.gz"; chmod 644 "$dir/pkmn.csv.gz"
out=$(docker run --rm -v "$vol:/data" -v "$dir:/import:ro" "$img" node dist/import/price-archive.mjs --game pokemon --source cardmarket --file /import/pkmn.csv.gz --dry-run); rc=$?
echo "== pokemon/cardmarket mit erfundenen IDs: exit $rc"; echo "$out" | grep -E '"status"|"unmapped"|"other-source"'
[[ $rc == 1 ]] || exit 1
set -e
echo "== Preisdatei nachher: $(size) Byte"
docker run --rm -v "$vol:/data" "$img" node -e "const D=require('better-sqlite3'); const db=new D('/data/prices/demo-game.sqlite',{readonly:true}); console.log(JSON.stringify({schema: db.prepare(\"select value from meta where key='schema_version'\").pluck().get(), runs: db.prepare('select count(*) n, sum(archive) a from import_run').get(), values: db.prepare('select count(*) from price_value').pluck().get(), periods: db.prepare('select count(*) from price_coverage').pluck().get(), archive: db.prepare(\"select status, date(last_day*86400,'unixepoch') last_day from price_archive\").get()}))"
docker start "$app" >/dev/null; healthy; echo "== App nach dem Import healthy"
