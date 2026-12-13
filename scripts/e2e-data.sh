#!/usr/bin/env bash
# E2E-Testdaten (Plan M5, A4) in einen neuen Ordner: das synthetisch versiegelte Paket wie im Rauchtest (k),
# der öffentliche Testschlüssel und ein Export über die Karten des Pakets. Nur synthetische Zahlen.
set -euo pipefail
out=${1:?Zielordner fehlt}
[[ ! -e "$out" || -z "$(ls -A "$out")" ]] || { echo "Zielordner ist nicht leer: $out" >&2; exit 1; }
mkdir -p "$out/register/registry" "$out/keys"
export PACKBINDER_TEST_MODULES=1
pnpm -s catalog:package build --games demo-game --data "$out/register" --work "$out/work" --out "$out/build" >/dev/null
pnpm -s catalog:package apply-register --data "$out/register" --out "$out/build" >/dev/null
version=$(node -p "require(process.argv[1]).version" "$out/build/build.json")
pnpm -s catalog:package seal --out "$out/build" --version "$version" --data-commit synthetic-e2e --key-file tests/fixtures/catalog-keys/test.key >/dev/null
pnpm -s catalog:package verify --dir "$out/build/package" --keys tests/fixtures/catalog-keys/trusted >/dev/null
mv "$out/build/package" "$out/package"
cp tests/fixtures/catalog-keys/trusted/test.pub "$out/keys/"
pnpm -s exec tsx scripts/e2e-export.ts "$out/package" demo-game "$out/export.json"
rm -rf "$out/build" "$out/work" "$out/register"
chmod -R a+rX "$out"
