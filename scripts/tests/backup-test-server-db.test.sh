#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
cleanup() {
  rm -f "$work/scripts/backup-test-server-db.sh" "$work/docker/.env.test" \
    "$work/bin/docker" "$work/bin/pg_dump" "$work/output/"* "$work/output-missing/"*
  rmdir "$work/scripts" "$work/docker" "$work/bin" "$work/output" "$work/output-missing" "$work"
}
trap cleanup EXIT

mkdir "$work/scripts" "$work/docker" "$work/bin" "$work/output" "$work/output-missing"
cp "$root/scripts/backup-test-server-db.sh" "$work/scripts/"
cat >"$work/docker/.env.test" <<'EOF'
POSTGRES_USER=test_user
POSTGRES_PASSWORD=test_password
POSTGRES_DB=app_db
KEYCLOAK_DB=keycloak_db
EOF
cat >"$work/bin/docker" <<'EOF'
#!/usr/bin/env bash
set -eu
if [[ "$4" == ps ]]; then
  echo 'postgres Up'
else
  shift 6
  export POSTGRES_USER=test_user
  if [[ "${BACKUP_TEST_MISSING_PASSWORD:-}" == 1 ]]; then
    unset POSTGRES_PASSWORD
  else
    export POSTGRES_PASSWORD=test_password
  fi
  exec "$@"
fi
EOF
cat >"$work/bin/pg_dump" <<'EOF'
#!/usr/bin/env bash
set -eu
[[ "${PGPASSWORD:-}" == "$POSTGRES_PASSWORD" ]]
[[ "$1" == --no-password && "$2" == -U && "$3" == "$POSTGRES_USER" && "$4" == -d ]]
printf '%s\n' "$5"
EOF
chmod +x "$work/bin/docker" "$work/bin/pg_dump"

PATH="$work/bin:$PATH" bash "$work/scripts/backup-test-server-db.sh" \
  --output "$work/output" --keep 1000000
app=("$work/output"/angrybirdman_*.sql.gz)
keycloak=("$work/output"/keycloak_*.sql.gz)
[[ "$(gzip -dc "${app[0]}")" == app_db ]]
[[ "$(gzip -dc "${keycloak[0]}")" == keycloak_db ]]
printf 'PASS both backups authenticate without exposing a password argument\n'

if BACKUP_TEST_MISSING_PASSWORD=1 PATH="$work/bin:$PATH" \
  bash "$work/scripts/backup-test-server-db.sh" --output "$work/output-missing" --keep 1000000; then
  echo 'FAIL backup unexpectedly succeeded without the container password' >&2
  exit 1
fi
printf 'PASS missing password fails without prompting\n'
