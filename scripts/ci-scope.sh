#!/usr/bin/env bash
set -euo pipefail

# Unknown events, missing history and diff errors must keep the expensive gates.
catalog=true
arm64=true
e2e=true
docs_only=false
if [[ "${GITHUB_EVENT_NAME:-}" == schedule ]]; then
  nightly_skip=false
  previous=
  reason='Vollprogramm, kein sicherer Vergleich'
  if [[ "${GITHUB_REF:-}" == refs/heads/main && -n "${GH_TOKEN:-}" && -n "${GITHUB_REPOSITORY:-}" &&
        "${GITHUB_RUN_ID:-}" =~ ^[1-9][0-9]{0,17}$ && "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ ]]; then
    # Filter before limiting, so failed and running nights cannot hide the last success.
    endpoint="repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?event=schedule&branch=main&status=success&per_page=1"
    fields='.workflow_runs[0] | [.id, .event, .head_branch, .status, .conclusion, .head_sha] | @tsv'
    # Keep both IDs within signed Bash arithmetic and require exactly one complete row.
    success=$'^([1-9][0-9]{0,17})\tschedule\tmain\tcompleted\tsuccess\t([0-9a-f]{40})$'
    if row=$(gh api "$endpoint" --jq "$fields") && [[ "$row" =~ $success ]] &&
       (( BASH_REMATCH[1] < GITHUB_RUN_ID )); then
      previous=${BASH_REMATCH[2]}
      if [[ "$previous" == "$GITHUB_SHA" ]]; then
        nightly_skip=true
        catalog=false
        arm64=false
        e2e=false
        reason='Nur Audit, gleicher Commit'
      else
        reason='Vollprogramm, anderer Commit'
      fi
    fi
  fi
  printf 'nightly_skip=%s\n' "$nightly_skip"
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf 'Nachtlauf: %s (aktuell %s, letzter Erfolg %s)\n' "$reason" "${GITHUB_SHA:-unbekannt}" "${previous:-unbekannt}" >> "$GITHUB_STEP_SUMMARY"
  fi
fi
if [[ "${GITHUB_EVENT_NAME:-}" == push && "${GITHUB_REF:-}" == refs/heads/* ]]; then
  paths=$(mktemp)
  trap 'rm -f "$paths"' EXIT
  # Branch: whole branch since merge base. Main: previous push revision (one
  # commit for squash merges). No reliable base/diff means all gates stay on.
  if [[ "$GITHUB_REF" == refs/heads/main ]]; then
    base=$(git rev-parse --verify "${GITHUB_EVENT_BEFORE:-HEAD^}^{commit}" 2>/dev/null) || base=
  else
    base=$(git merge-base refs/remotes/origin/main HEAD 2>/dev/null) || base=
  fi
  if [[ -n "$base" ]] && git diff --no-ext-diff --no-renames --name-only -z "$base" HEAD > "$paths" && [[ -s "$paths" ]]; then
    catalog=false
    arm64=false
    e2e=false
    docs_only=true
    while IFS= read -r -d '' path; do
      case "$path" in
        site/*|mirror/*|docs/design/*) docs_only=false ;;
        catalog/LICENSE-DATA.md) docs_only=false; catalog=true ;;
        docs/*|*.md) ;;
        *) docs_only=false ;;
      esac
      case "$path" in
        src/core/pricing/*|src/core/userdata/instance/*|src/core/catalog/*|src/core/db/*|src/core/modules/*|src/core/jobs/*|src/core/images/*|src/core/runtime.ts|src/core/config.ts|src/core/auth/critical.ts|src/core/auth/busy.ts|src/core/auth/sign-in-limit.ts|src/app/api/auth/*|src/app/_lib/upload.ts|modules/*|drizzle/*|scripts/catalog-*|scripts/ci-*|tests/helpers/catalog*|tests/helpers/demo-sources.ts|tests/contract/*|tests/gates/ci-*|package.json|pnpm-lock.yaml|vitest*.config.ts|.github/workflows/*)
          catalog=true
          ;;
      esac
      # E2E (Plan M5): Oberfläche, Texte, Kern-Kommandos unter der Oberfläche, Abhängigkeiten und der E2E-Weg selbst.
      case "$path" in
        src/app/*|src/components/*|messages/*|e2e/*|src/core/auth/*|src/core/collection/*|src/core/pricing/*|src/core/exchange/*|src/core/themes/*|src/core/setup/*|src/core/images/*|next.config.*|package.json|pnpm-lock.yaml|playwright.config.ts|scripts/e2e-*|scripts/ci-*|src/proxy.ts|src/i18n/*|src/instrumentation.ts|src/core/e2e-seed.ts|src/core/userdata/instance/e2e-seed.ts|tests/helpers/e2e-data.ts|tests/contract/fixtures/ok-full/*|.github/workflows/*|Dockerfile|docker/*)
          e2e=true
          ;;
      esac
    done < "$paths"
    # Main reuses branch acceptance for browser probes; catalog paths still
    # request their scale/memory checks. Manual/tag runs remain full.
    # A newer main push can replace a pending run, so even a documentation
    # commit must keep the regular checks for code inherited from that run.
    if [[ "$GITHUB_REF" == refs/heads/main ]]; then e2e=false; docs_only=false; fi
    if [[ "$docs_only" == true ]]; then catalog=false; e2e=false; fi
  fi
fi
printf 'catalog=%s\narm64=%s\ne2e=%s\ndocs_only=%s\n' "$catalog" "$arm64" "$e2e" "$docs_only"
