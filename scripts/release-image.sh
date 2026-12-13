#!/usr/bin/env bash
# Release-Weg (docs/betrieb/ci.md#release): geprüfte Images unverändert nach GHCR und Bestätigung aus der Registry.
#   push <image-id> <ziel:tag> <amd64|arm64>        schiebt das Image mit dieser ID, gibt den bestätigten Plattform-Digest aus
#   list <ref> <amd64-digest> <arm64-digest>        prüft, dass die Liste genau diese beiden Plattformen enthält, gibt ihren Digest aus
#   pull <ref> <amd64-digest> <arm64-digest>        wie list, zieht danach beide Plattformen über den Digest der Liste
# Manifeste kommen roh aus `docker buildx imagetools inspect --raw`; einmal über den Tag, danach nur noch über Digests.
set -euo pipefail

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail() { echo "FEHLER: $*" >&2; exit 1; }
digest() { [[ "$1" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "kein Digest: $1"; }
# Rohes Manifest in Datei $2, Ausgabe sein Digest; bei Abruf über einen Digest muss der Inhalt dazu passen.
raw() {
  docker buildx imagetools inspect --raw "$1" > "$2" || fail "$1 nicht lesbar"
  local got
  got="sha256:$(sha256sum < "$2" | cut -d' ' -f1)"
  [[ "$1" != *@sha256:* || "${1##*@}" == "$got" ]] || fail "$1 passt nicht zu seinem Digest ($got)"
  echo "$got"
}
is_index() { jq -e 'has("manifests")' "$1" >/dev/null; }

push() {
  local id=$1 target=$2 arch=$3 repo=${2%:*} top platform config tested
  digest "$id"
  [[ "$arch" == amd64 || "$arch" == arm64 ]] || fail "Architektur $arch"
  # Was geprüft wurde: klassisch die Config (= Image-ID), bei containerd das Plattformmanifest im Index der ID.
  tested=$(docker image inspect --platform "linux/$arch" --format '{{.Id}}' "$id") || fail "geprüftes Image $id fehlt"
  docker tag "$id" "$target"
  docker push "$target" >&2
  top=$(raw "$target" "$work/top")
  if is_index "$work/top"; then
    # Ein containerd-Index enthält neben dem Plattformmanifest Attestierungen (unknown/unknown); genau eines für linux/$arch.
    mapfile -t platforms < <(jq -r --arg arch "$arch" \
      '.manifests[] | select(.platform.os == "linux" and .platform.architecture == $arch) | .digest' "$work/top")
    (( ${#platforms[@]} == 1 )) || fail "$target: ${#platforms[@]} Manifeste für linux/$arch im Index $top"
    platform=${platforms[0]}
    digest "$platform"
    raw "$repo@$platform" "$work/platform" >/dev/null
  else
    platform=$top
    cp "$work/top" "$work/platform"
  fi
  config=$(jq -r '.config.digest // empty' "$work/platform")
  if [[ "$platform" != "$tested" && "$config" != "$id" ]]; then
    fail "$target: in der Registry liegt nicht das geprüfte Image (Plattform $platform, Config $config; geprüft $id)"
  fi
  echo "$platform"
}

list() {
  local ref=$1 amd64=$2 arm64=$3 top
  digest "$amd64"; digest "$arm64"
  top=$(raw "$ref" "$work/list")
  is_index "$work/list" || fail "$ref ist keine Mehrplattform-Liste"
  if [[ $(jq -r '.manifests[] | "\(.platform.os // "?")/\(.platform.architecture // "?") \(.digest)"' "$work/list" | sort) \
     != $(printf 'linux/amd64 %s\nlinux/arm64 %s\n' "$amd64" "$arm64" | sort) ]]; then
    fail "$ref enthält nicht genau die geprüften Plattformen ($(jq -c '[.manifests[] | {platform, digest}]' "$work/list"))"
  fi
  echo "$top"
}

pull() {
  local ref=$1 repo=${1%:*} top arch expected pulled
  top=$(list "$@")
  for arch in amd64 arm64; do
    expected=$2; [[ "$arch" == arm64 ]] && expected=$3
    docker pull --platform "linux/$arch" "$repo@$top" >&2
    pulled=$(docker image inspect --platform "linux/$arch" --format '{{.Id}}' "$repo@$top") || fail "linux/$arch nach dem Ziehen nicht da"
    # containerd meldet das Plattformmanifest, der klassische Speicher die Config darin.
    [[ "$pulled" == "$expected" ]] && continue
    raw "$repo@$expected" "$work/pulled" >/dev/null
    [[ "$pulled" == "$(jq -r '.config.digest' "$work/pulled")" ]] || fail "linux/$arch: gezogen $pulled, bestätigt $expected"
  done
  echo "$top"
}

case "${1:-}" in
  push) (( $# == 4 )) || fail 'Aufruf: push <image-id> <ziel:tag> <arch>'; push "${@:2}" ;;
  list|pull) (( $# == 4 )) || fail "Aufruf: $1 <ref> <amd64-digest> <arm64-digest>"; "$1" "${@:2}" ;;
  *) fail 'Aufruf: release-image.sh push|list|pull …' ;;
esac
