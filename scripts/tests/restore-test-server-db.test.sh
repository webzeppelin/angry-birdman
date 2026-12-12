#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
cleanup() {
  rm -f "$work/scripts/restore-test-server-db.sh" "$work/docker/.env.test" \
    "$work/bin/docker" "$work/bin/psql" "$work/backup.sql.gz" \
    "$work/backup.sql.gz.sha256" "$work/other.sql.gz" "$work/restored" "$work/started" "$work/output"
  rmdir "$work/scripts" "$work/docker" "$work/bin" "$work"
}
trap cleanup EXIT

mkdir "$work/scripts" "$work/docker" "$work/bin"
cp "$root/scripts/restore-test-server-db.sh" "$work/scripts/"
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
  : >"$RESTORE_TEST_STARTED"
  shift 6
  export POSTGRES_USER=test_user POSTGRES_PASSWORD=test_password
  exec "$@"
fi
EOF
cat >"$work/bin/psql" <<'EOF'
#!/usr/bin/env bash
set -eu
if [[ "${PGPASSWORD:-}" != "$POSTGRES_PASSWORD" ]]; then
  echo 'password not supplied' >&2
  exit 2
fi
strict=false
for arg in "$@"; do
  [[ "$arg" != ON_ERROR_STOP=1 ]] || strict=true
done
input="$(cat)"
if [[ "$input" == *INVALID_SQL* ]] && [[ "$strict" == true ]]; then
  echo 'SQL error' >&2
  exit 3
fi
printf '%s\n' "$input" >"$RESTORE_TEST_OUTPUT"
EOF
chmod +x "$work/bin/docker" "$work/bin/psql"
export PATH="$work/bin:$PATH" RESTORE_TEST_OUTPUT="$work/restored" RESTORE_TEST_STARTED="$work/started"
failures=0

printf 'SELECT 1;\n' | gzip >"$work/backup.sql.gz"
sha256sum "$work/backup.sql.gz" >"$work/backup.sql.gz.sha256"
if bash "$work/scripts/restore-test-server-db.sh" --app "$work/backup.sql.gz" --yes >"$work/output" 2>&1 &&
  [[ "$(cat "$work/restored")" == 'SELECT 1;' ]]; then
  printf 'PASS valid backup restores using password authentication\n'
else
  echo 'FAIL valid backup did not restore using password authentication' >&2
  failures=$((failures + 1))
fi

printf 'INVALID_SQL\n' | gzip >"$work/backup.sql.gz"
sha256sum "$work/backup.sql.gz" >"$work/backup.sql.gz.sha256"
if bash "$work/scripts/restore-test-server-db.sh" --app "$work/backup.sql.gz" --yes >"$work/output" 2>&1; then
  echo 'FAIL SQL errors must fail the restore' >&2
  failures=$((failures + 1))
elif grep -q 'SQL error' "$work/output"; then
  printf 'PASS SQL errors are surfaced and fail the restore\n'
else
  echo 'FAIL restore did not surface the SQL error' >&2
  failures=$((failures + 1))
fi

printf 'SELECT 2;\n' | gzip >"$work/backup.sql.gz"
rm -f "$work/restored" "$work/started"
if bash "$work/scripts/restore-test-server-db.sh" --app "$work/backup.sql.gz" --yes >"$work/output" 2>&1; then
  echo 'FAIL checksum mismatch must fail even with --yes' >&2
  failures=$((failures + 1))
elif [[ -e "$work/started" ]]; then
  echo 'FAIL restore ran after checksum mismatch' >&2
  failures=$((failures + 1))
else
  printf 'PASS checksum mismatch prevents restore with --yes\n'
fi

cp "$work/backup.sql.gz" "$work/other.sql.gz"
sha256sum "$work/other.sql.gz" >"$work/backup.sql.gz.sha256"
printf 'SELECT 3;\n' | gzip >"$work/backup.sql.gz"
rm -f "$work/started"
if bash "$work/scripts/restore-test-server-db.sh" --app "$work/backup.sql.gz" --yes >"$work/output" 2>&1 ||
  [[ -e "$work/started" ]]; then
  echo 'FAIL checksum must verify the selected backup, not another file' >&2
  failures=$((failures + 1))
else
  printf 'PASS checksum verifies the selected backup\n'
fi

printf 'not a gzip archive\n' >"$work/backup.sql.gz"
sha256sum "$work/backup.sql.gz" >"$work/backup.sql.gz.sha256"
if bash "$work/scripts/restore-test-server-db.sh" --app "$work/backup.sql.gz" --yes >"$work/output" 2>&1; then
  echo 'FAIL invalid gzip archive must fail the restore' >&2
  failures=$((failures + 1))
else
  printf 'PASS invalid gzip archive fails the restore\n'
fi

(( failures == 0 ))
