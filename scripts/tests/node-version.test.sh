#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$root/scripts/node-version.sh"

for version in v26.15.1 v26.16.0 v27.0.0 v26.15.1+build.1 v99999999999999999999.0.0; do
  if ! node_version_supported "$version"; then
    printf 'FAIL rejected %s\n' "$version" >&2
    exit 1
  fi
done

for version in v24.24.0 v26.15.0 v26.15.1-rc.1 v27.0.0-rc.1 v26.15.01 v26.15.1+bad..build invalid; do
  if node_version_supported "$version"; then
    printf 'FAIL accepted %s\n' "$version" >&2
    exit 1
  fi
done

printf 'PASS Node version boundary and prerelease cases\n'

work="$(mktemp -d)"
trap '/usr/bin/rm -f "$work/dirname" "$work/date"; /usr/bin/rmdir "$work"' EXIT
ln -s /usr/bin/dirname "$work/dirname"
ln -s /usr/bin/date "$work/date"

cd "$root"
for script in install-dev.sh build-all.sh check-ready.sh; do
  if output="$(PATH="$work" /bin/bash "$root/scripts/$script" 2>&1)"; then
    printf 'FAIL %s accepted missing Node\n' "$script" >&2
    exit 1
  elif [[ "$output" != *"Node.js was not found or could not run"* ]]; then
    printf 'FAIL %s did not report why Node is unavailable: %s\n' "$script" "$output" >&2
    exit 1
  fi
done

printf 'PASS prerequisite scripts reject missing Node\n'
