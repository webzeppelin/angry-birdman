#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
workflow="$root/.github/workflows/deploy-prod.yml"
work="$(mktemp -d)"
cleanup() {
  rm -f "$work/remote.sh" "$work/git" "$work/docker" "$work/curl" "$work/sleep" \
    "$work/docker.log" "$work/output" "$work/project/docker/.env.prod" \
    "$work/project/scripts/validate-postgres-triplet.sh"
  rmdir "$work/project/docker" "$work/project/scripts" "$work/project" "$work"
}
trap cleanup EXIT
mkdir -p "$work/project/docker" "$work/project/scripts"
: >"$work/project/docker/.env.prod"

awk '
  /^          script: \|$/ { inside = 1; next }
  inside && /^      - name:/ { exit }
  inside {
    sub(/^            /, "")
    if ($0 == "cd /opt/angrybirdman") print "cd \"$DEPLOY_TEST_DIR\""
    else print
  }
' "$workflow" >"$work/remote.sh"
[[ -s "$work/remote.sh" ]]
cat >"$work/git" <<'EOF'
#!/usr/bin/env bash
exit "${TEST_GIT_STATUS:-0}"
EOF
cat >"$work/docker" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$DOCKER_TEST_LOG"
if [[ "$1" == compose && "$*" == *" ps "* ]]; then
  for service in "$@"; do :; done
  if [[ "${TEST_PS_ERROR_SERVICE:-}" == "$service" ]]; then
    echo 'Compose status query failed' >&2
    exit 1
  fi
  if [[ " $* " == *" -q "* ]]; then
    [[ "${TEST_STOPPED_SERVICE:-}" == "$service" ]] || echo "container-$service"
  else
    echo 'NAME SERVICE STATUS'
    if [[ "${TEST_STOPPED_SERVICE:-}" == "$service" ]]; then
      echo "container-$service $service Exited (1)"
    else
      echo "container-$service $service Up 5 minutes (healthy)"
    fi
  fi
fi
EOF
cat >"$work/curl" <<'EOF'
#!/usr/bin/env bash
echo 'health check' >>"$DOCKER_TEST_LOG"
exit "${TEST_CURL_STATUS:-0}"
EOF
cat >"$work/sleep" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
cat >"$work/project/scripts/validate-postgres-triplet.sh" <<'EOF'
#!/usr/bin/env bash
exit "${TEST_VALIDATOR_STATUS:-0}"
EOF
chmod +x "$work/git" "$work/docker" "$work/curl" "$work/sleep"
export PATH="$work:$PATH" DEPLOY_TEST_DIR="$work/project" DOCKER_TEST_LOG="$work/docker.log"
export GITHUB_TOKEN=test_token GITHUB_ACTOR=test_actor IMAGE_TAG=sha-test POSTGRES_UPGRADE_PRESERVE_IMAGES=true

if TEST_GIT_STATUS=1 bash "$work/remote.sh" >"$work/output" 2>&1 || [[ -e "$work/docker.log" ]]; then
  echo 'FAIL deployment continues after git pull fails' >&2
  exit 1
fi
printf 'PASS deployment stops when git pull fails\n'

rm -f "$work/docker.log"
if TEST_VALIDATOR_STATUS=1 bash "$work/remote.sh" >"$work/output" 2>&1 ||
  grep -q '^compose ' "$work/docker.log"; then
  echo 'FAIL deployment continues after PostgreSQL validation fails' >&2
  exit 1
fi
printf 'PASS deployment stops when PostgreSQL validation fails\n'

rm -f "$work/docker.log"
if TEST_CURL_STATUS=1 bash "$work/remote.sh" >"$work/output" 2>&1; then
  echo 'FAIL deployment succeeds after its health check fails' >&2
  exit 1
fi
grep -q '^health check$' "$work/docker.log"
printf 'PASS deployment fails when the health check fails\n'

rm -f "$work/docker.log"
if bash "$work/remote.sh" >"$work/output" 2>&1; then
  printf 'PASS deployment accepts running Compose services\n'
else
  echo 'FAIL deployment rejected running Compose services' >&2
  exit 1
fi

if TEST_STOPPED_SERVICE=postgres bash "$work/remote.sh" >"$work/output" 2>&1; then
  echo 'FAIL deployment accepted a stopped service' >&2
  exit 1
fi
grep -q 'postgres failed' "$work/output"
printf 'PASS deployment rejects a stopped service\n'

if TEST_PS_ERROR_SERVICE=postgres bash "$work/remote.sh" >"$work/output" 2>&1; then
  echo 'FAIL deployment accepted a failed Compose status query' >&2
  exit 1
fi
grep -q 'Compose status query failed' "$work/output"
printf 'PASS deployment rejects a failed Compose status query\n'
