#!/usr/bin/env bash
set -euo pipefail

script="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/validate-postgres-triplet.sh"
source "$(dirname "$script")/compose-version.sh"
postgres18_image='postgres:18.7-alpine3.25@sha256:28d7b78a525431923d3d0131e6c35b0daea76c6f05d764fecfadc72f6203e607'
failures=0
test_dir="$(mktemp -d)"
env_file="$test_dir/env"
real_docker="$(command -v docker)"
export REAL_DOCKER="$real_docker"
export MOCK_DOCKER_VOLUMES=''
cat >"$test_dir/docker" <<'EOF'
#!/usr/bin/env bash
if [[ "$*" == "volume ls --format {{.Name}}" ]]; then
  if [[ "${MOCK_DOCKER_VOLUMES}" == ERROR ]]; then
    exit 1
  fi
  printf '%s\n' "$MOCK_DOCKER_VOLUMES"
else
  exec "$REAL_DOCKER" "$@"
fi
EOF
chmod +x "$test_dir/docker"
export PATH="$test_dir:$PATH"
trap 'rm -f "$env_file" "$test_dir/docker"; rmdir "$test_dir"' EXIT

if [[ ! -f "$script" ]]; then
  printf 'FAIL PostgreSQL triplet validator is missing\n' >&2
  exit 1
fi

write_env_file() {
  : >"$env_file"
  if (($#)); then
    printf '%s\n' "$@" >"$env_file"
  fi
}

assert_pass() {
  local environment="$1"
  local label="$2"
  shift 2
  local output

  write_env_file "$@"
  if output=$(env -u POSTGRES_IMAGE -u POSTGRES_VOLUME_NAME -u POSTGRES_DATA_MOUNT \
    bash "$script" "$environment" --env-file "$env_file" 2>&1); then
    if [[ "$label" == *' default' && "$output" != *'Pinned PostgreSQL 18'* ]]; then
      printf 'FAIL %s: default did not select PostgreSQL 18: %s\n' "$label" "$output"
      failures=$((failures + 1))
    else
      printf 'PASS %s\n' "$label"
    fi
  else
    printf 'FAIL %s: %s\n' "$label" "$output"
    failures=$((failures + 1))
  fi
}

assert_fail() {
  local environment="$1"
  local label="$2"
  shift 2
  local output

  write_env_file "$@"
  if output=$(env -u POSTGRES_IMAGE -u POSTGRES_VOLUME_NAME -u POSTGRES_DATA_MOUNT \
    bash "$script" "$environment" --env-file "$env_file" 2>&1); then
    printf 'FAIL %s: unexpectedly accepted\n' "$label"
    failures=$((failures + 1))
  elif [[ "$output" == *'ERROR:'* ]]; then
    printf 'PASS %s\n' "$label"
  else
    printf 'FAIL %s: unexpected validator error: %s\n' "$label" "$output"
    failures=$((failures + 1))
  fi
}

for environment in local test prod; do
  case "$environment" in
    local) volume=angrybirdman-postgres-data-pg18 ;;
    test) volume=angrybirdman-test-postgres-data-pg18 ;;
    prod) volume=angrybirdman-prod-postgres-data-pg18 ;;
  esac
  assert_pass "$environment" "$environment default"
  case "$environment" in
    local) volume=angrybirdman-postgres-data ;;
    test) volume=angrybirdman-test-postgres-data ;;
    prod) volume=angrybirdman-prod-postgres-data ;;
  esac
  assert_pass "$environment" "$environment explicit PostgreSQL 15" \
    POSTGRES_IMAGE=postgres:15-alpine \
    "POSTGRES_VOLUME_NAME=$volume" \
    POSTGRES_DATA_MOUNT=/var/lib/postgresql/data
  case "$environment" in
    local) volume=angrybirdman-postgres-data-pg18 ;;
    test) volume=angrybirdman-test-postgres-data-pg18 ;;
    prod) volume=angrybirdman-prod-postgres-data-pg18 ;;
  esac
  assert_pass "$environment" "$environment pinned PostgreSQL 18" \
    "POSTGRES_IMAGE=$postgres18_image" \
    "POSTGRES_VOLUME_NAME=$volume" \
    POSTGRES_DATA_MOUNT=/var/lib/postgresql
done

for environment in local test prod; do
  case "$environment" in
    local) example=.env.example ;;
    test) example=docker/.env.test.example ;;
    prod) example=docker/.env.prod.example ;;
  esac
  output=$(env -u POSTGRES_IMAGE -u POSTGRES_VOLUME_NAME -u POSTGRES_DATA_MOUNT \
    bash "$script" "$environment" --env-file "$example" 2>&1) || output="ERROR: $output"
  if [[ "$output" == *'Pinned PostgreSQL 18'* ]]; then
    printf 'PASS %s example selects PostgreSQL 18\n' "$environment"
  else
    printf 'FAIL %s example does not select PostgreSQL 18\n' "$environment"
    failures=$((failures + 1))
  fi
done

for environment in local test prod; do
  case "$environment" in
    local) volume=angrybirdman-postgres-data ;;
    test) volume=angrybirdman-test-postgres-data ;;
    prod) volume=angrybirdman-prod-postgres-data ;;
  esac
  export MOCK_DOCKER_VOLUMES="$volume"
  assert_fail "$environment" "$environment implicit default with retained PostgreSQL 15 volume"
  assert_pass "$environment" "$environment explicit PostgreSQL 18 with retained PostgreSQL 15 volume" \
    "POSTGRES_IMAGE=$postgres18_image" \
    "POSTGRES_VOLUME_NAME=$volume-pg18" \
    POSTGRES_DATA_MOUNT=/var/lib/postgresql
done
export MOCK_DOCKER_VOLUMES=ERROR
assert_fail local 'cannot inspect Docker volumes'
export MOCK_DOCKER_VOLUMES=''

assert_fail local 'partial triplet' POSTGRES_IMAGE=postgres:15-alpine
assert_fail local 'partial volume' POSTGRES_VOLUME_NAME=angrybirdman-postgres-data
assert_fail local 'partial mount' POSTGRES_DATA_MOUNT=/var/lib/postgresql/data
assert_fail local 'wrong PostgreSQL 18 volume' \
  "POSTGRES_IMAGE=$postgres18_image" \
  POSTGRES_VOLUME_NAME=angrybirdman-postgres-data \
  POSTGRES_DATA_MOUNT=/var/lib/postgresql
assert_fail local 'wrong PostgreSQL 18 mount' \
  "POSTGRES_IMAGE=$postgres18_image" \
  POSTGRES_VOLUME_NAME=angrybirdman-postgres-data-pg18 \
  POSTGRES_DATA_MOUNT=/var/lib/postgresql/data
assert_fail local 'unpinned PostgreSQL 18 image' \
  POSTGRES_IMAGE=postgres:18-alpine \
  POSTGRES_VOLUME_NAME=angrybirdman-postgres-data-pg18 \
  POSTGRES_DATA_MOUNT=/var/lib/postgresql
assert_fail local 'PostgreSQL 15 with a new volume' \
  POSTGRES_IMAGE=postgres:15-alpine \
  POSTGRES_VOLUME_NAME=angrybirdman-postgres-data-pg18 \
  POSTGRES_DATA_MOUNT=/var/lib/postgresql

if compose_version_supported v2.28.0; then
  printf 'PASS minimum supported Docker Compose version\n'
else
  printf 'FAIL minimum supported Docker Compose version was rejected\n'
  failures=$((failures + 1))
fi

if compose_version_supported v2.27.9; then
  printf 'FAIL unsupported Docker Compose version was accepted\n'
  failures=$((failures + 1))
else
  printf 'PASS unsupported Docker Compose version\n'
fi

if compose_version_supported v3.0.0; then
  printf 'PASS newer Docker Compose major version\n'
else
  printf 'FAIL newer Docker Compose major version was rejected\n'
  failures=$((failures + 1))
fi

startup_helpers=(
  scripts/backup-db.sh
  scripts/backup-keycloak-db.sh
  scripts/create-keycloak-realm.sh
  scripts/delete-newdoodles.sh
  scripts/import-newdoodles.sh
  scripts/reset-db.sh
  scripts/restore-db.sh
  scripts/restore-keycloak-db.sh
)
for helper in "${startup_helpers[@]}"; do
  if grep -Eq 'docker(-compose| compose) up' "$helper"; then
    printf 'FAIL %s recommends unguarded Compose startup\n' "$helper"
    failures=$((failures + 1))
  elif ! grep -Fq 'npm run docker:up' "$helper"; then
    printf 'FAIL %s does not recommend the guarded startup command\n' "$helper"
    failures=$((failures + 1))
  else
    printf 'PASS %s uses guarded startup advice\n' "$helper"
  fi
done

if jq -e '.scripts["docker:up"] | type == "string" and startswith("bash scripts/validate-postgres-triplet.sh local && docker compose up -d")' package.json >/dev/null; then
  printf 'PASS guarded local Compose startup command\n'
else
  printf 'FAIL local Compose startup command does not run the validator\n'
  failures=$((failures + 1))
fi

if (( failures > 0 )); then
  printf '%s test(s) failed\n' "$failures" >&2
  exit 1
fi

printf 'All PostgreSQL Compose triplet tests passed\n'
