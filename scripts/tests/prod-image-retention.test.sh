#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
workflow="$root/.github/workflows/deploy-prod.yml"
work="$(mktemp -d)"
cleanup() {
  rm -f "$work/docker" "$work/cleanup.sh" "$work/log"
  rmdir "$work"
}
trap cleanup EXIT

if ! grep -Fq 'POSTGRES_UPGRADE_PRESERVE_IMAGES: ${{ vars.POSTGRES_UPGRADE_PRESERVE_IMAGES }}' "$workflow" ||
  ! grep -Eq 'envs:.*POSTGRES_UPGRADE_PRESERVE_IMAGES' "$workflow"; then
  echo 'FAIL production workflow does not forward the image-retention setting' >&2
  exit 1
fi

awk '
  /# Begin image retention guard/ { found = 1 }
  found { print }
  /# End image retention guard/ { complete = 1; exit }
  END { if (!complete) exit 1 }
' "$workflow" >"$work/cleanup.sh"

cat >"$work/docker" <<'EOF'
#!/usr/bin/env bash
if [[ "$1" == images ]]; then
  echo 'ghcr.io/webzeppelin/angry-birdman-api:sha-old'
else
  printf '%s\n' "$*" >>"$DOCKER_TEST_LOG"
fi
EOF
chmod +x "$work/docker"
export PATH="$work:$PATH" DOCKER_TEST_LOG="$work/log" IMAGE_TAG=sha-new

POSTGRES_UPGRADE_PRESERVE_IMAGES=true bash "$work/cleanup.sh"
if [[ -e "$work/log" ]]; then
  echo 'FAIL production cleanup ran while image retention was enabled' >&2
  exit 1
fi
printf 'PASS production image retention skips cleanup\n'

POSTGRES_UPGRADE_PRESERVE_IMAGES=false bash "$work/cleanup.sh"
if ! grep -q '^rmi ' "$work/log" || ! grep -q '^image prune -f$' "$work/log"; then
  echo 'FAIL production cleanup did not run when retention was disabled' >&2
  exit 1
fi
printf 'PASS production cleanup runs when image retention is disabled\n'
