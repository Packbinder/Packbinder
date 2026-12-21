#!/usr/bin/env bash
# E2E gegen ein gebautes Image (Plan M5): App-Container mit E2E-Testdaten (A4), Browser aus dem gepinnten
# Playwright-Image in derselben Netzwerk-Umgebung, als Nutzer des Runners (nichts als Root auf dem Runner).
# Aufruf: scripts/e2e-ci.sh <image> [platform]
set -euo pipefail
image=${1:?Image fehlt}
platform=${2:-linux/amd64}
version=$(node -p "require('./node_modules/@playwright/test/package.json').version")
playwright="mcr.microsoft.com/playwright:v${version}-noble"
app="packbinder-e2e-$$"
# Kennzeichen beider Container: Wird der Lauf abgebrochen, greift der Trap nicht; dann räumt der Schritt `if: always()` in ci.yml über dieses Label auf.
run_label="packbinder-e2e-run=${GITHUB_RUN_ID:-local}"
data=$(mktemp -d "${RUNNER_TEMP:-/tmp}/packbinder-e2e-XXXXXX")
cleanup() {
  status=$?
  # Bei Fehlern das Ende des App-Protokolls in die Ausgabe des Laufs (keine Artefakte).
  [[ "$status" == 0 ]] || docker logs --tail 80 "$app" 2>&1 || true
  docker rm -f "$app" >/dev/null 2>&1 || true
  rm -rf "$data"
}
trap cleanup EXIT
# Ein Passwort für Erstkonto und E2E-Zweitkonto, je Lauf erzeugt; nur als Name an die Container (nicht in der Befehlszeile).
export TEST_PASSWORD="${TEST_PASSWORD:-$(node -e "process.stdout.write(require('crypto').randomBytes(18).toString('base64url'))")}"
chmod 0755 "$data"
bash scripts/e2e-data.sh "$data/e2e"
docker run -d --platform "$platform" --name "$app" --label "$run_label" \
  -e BASE_URL=http://localhost:3000 -e CATALOG_UPDATE=false -e CATALOG_URL=off -e REGISTRATION_OPEN=false -e SIGNUP_LIMIT_PER_HOUR=1000 \
  -e CATALOG_PACKAGE=on -e CATALOG_PACKAGE_DIR=/e2e/package -e CATALOG_PUBLIC_KEYS=/e2e/keys \
  -e TEST_PASSWORD -e PACKBINDER_TEST_MODULES=1 -e E2E_SEED=1 -e E2E_SEED_GAMES=demo-game -e PACKBINDER_TEST_IMAGE_URL=http://127.0.0.1:3219/ \
  -e RESEND_API_KEY=re_e2e_synthetic -e 'MAIL_FROM=Packbinder <noreply@example.test>' \
  --mount "type=bind,src=$data/e2e,dst=/e2e,readonly" "$image" >/dev/null
for n in $(seq 1 120); do
  status=$(docker inspect -f '{{.State.Health.Status}}' "$app" 2>/dev/null || echo missing)
  [[ "$status" == healthy ]] && break
  if [[ "$status" == missing || "$(docker inspect -f '{{.State.Running}}' "$app")" != true ]]; then echo 'App-Container läuft nicht' >&2; exit 1; fi
  [[ "$n" == 120 ]] && { echo 'App-Container nicht gesund' >&2; exit 1; }
  sleep 1
done
# Einrichtungscode (Spec Erster Start §2) dorthin, wo das Setup-Projekt ihn liest: E2E_DATA_DIR/instance/setup-code.
mkdir -p "$data/e2e/instance"
docker exec "$app" cat /data/setup-code > "$data/e2e/instance/setup-code"
# Drei Minuten über dem globalTimeout der CI in playwright.config.ts (40 min): Laden des Playwright-Images, Start und Bericht liegen
# innerhalb dieser Grenze; eine Minute reichte nicht (Suite grün in 24,9 von 25 Minuten, Container trotzdem nach 26 abgebrochen).
timeout 2580 docker run --rm --label "$run_label" --network "container:$app" --user "$(id -u):$(id -g)" --ipc=host \
  -e HOME=/tmp -e CI=1 -e E2E_BASE_URL=http://localhost:3000 -e TEST_PASSWORD -e E2E_DATA_DIR=/e2e \
  --mount "type=bind,src=$data/e2e,dst=/e2e,readonly" \
  -v "$PWD:/work" -w /work "$playwright" node node_modules/@playwright/test/cli.js test
