#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
work="$(mktemp -d)"
id="$(basename "$work" | tr -cd '[:alnum:]' | tr '[:upper:]' '[:lower:]')"
container="angrybirdman-pg18-fresh-$id"
volume="$container-data"
volume_created=false
container_created=false

cleanup() {
  if [[ "$container_created" == true ]]; then
    docker rm -f "$container" >/dev/null
  fi
  if [[ "$volume_created" == true ]]; then
    docker volume rm "$volume" >/dev/null
  fi
  rmdir "$work"
}
trap cleanup EXIT

if docker container inspect "$container" >/dev/null 2>&1 ||
  docker volume inspect "$volume" >/dev/null 2>&1; then
  echo 'Refusing to reuse a verification container or volume' >&2
  exit 1
fi

for environment in local test prod; do
  case "$environment" in
    local)
      compose=(docker compose --env-file .env.example)
      user=angrybirdman
      db=angrybirdman
      keycloak=keycloak
      init_args='--encoding=UTF8 --lc-collate=en_US.UTF-8 --lc-ctype=en_US.UTF-8'
      ;;
    test)
      compose=(docker compose -f docker/docker-compose.test.yml --env-file docker/.env.test.example)
      user=angrybirdman_test
      db=angrybirdman_test
      keycloak=keycloak_test
      init_args=''
      ;;
    prod)
      compose=(docker compose -f docker/docker-compose.prod.yml --env-file docker/.env.prod.example)
      user=angrybirdman_prod
      db=angrybirdman
      keycloak=keycloak
      init_args=''
      ;;
  esac

  config="$(env -u POSTGRES_IMAGE -u POSTGRES_VOLUME_NAME -u POSTGRES_DATA_MOUNT \
    "${compose[@]}" config --format json)"
  image="$(jq -er '.services.postgres.image' <<<"$config")"
  mount="$(jq -er '.services.postgres.volumes[] | select(.type == "volume" and .source == "postgres_data") | .target' <<<"$config")"
  docker volume create "$volume" >/dev/null
  volume_created=true

  start() {
    docker run -d --name "$container" --network none \
      --mount "type=volume,source=$volume,target=$mount" \
      --mount "type=bind,source=$root/database/postgres/init,target=/docker-entrypoint-initdb.d,readonly" \
      -e "POSTGRES_USER=$user" -e POSTGRES_PASSWORD=temporary-verification-only \
      -e "POSTGRES_DB=$db" -e "POSTGRES_MULTIPLE_DATABASES=$db,$keycloak" \
      -e "POSTGRES_INITDB_ARGS=$init_args" "$image" >/dev/null
    container_created=true
  }

  start
  ready=false
  for _ in {1..60}; do
    if [[ "$(docker inspect --format '{{.State.Status}}' "$container")" == exited ]]; then
      break
    fi
    if docker logs "$container" 2>&1 | grep -q 'PostgreSQL init process complete' &&
      docker exec "$container" pg_isready -U "$user" -d "$db" >/dev/null 2>&1; then
      ready=true
      break
    fi
    sleep 1
  done
  if [[ "$ready" != true ]]; then
    docker logs "$container" >&2
    echo "FAIL $environment fresh PostgreSQL initialization" >&2
    exit 1
  fi

  result="$(docker exec -i "$container" psql -X -v ON_ERROR_STOP=1 -U "$user" -d "$db" -At \
    -v "app_db=$db" -v "keycloak_db=$keycloak" <<'SQL'
SELECT current_setting('server_version_num')::integer / 10000;
SELECT count(*) FROM pg_database WHERE datname IN (:'app_db', :'keycloak_db');
SELECT count(*) FROM pg_extension WHERE extname IN ('uuid-ossp', 'pg_trgm');
CREATE TABLE pg18_verification (value integer NOT NULL);
INSERT INTO pg18_verification VALUES (42);
SQL
)"
  [[ "$result" == $'18\n2\n2\nCREATE TABLE\nINSERT 0 1' ]] || {
    echo "FAIL $environment database initialization checks: $result" >&2
    exit 1
  }

  docker rm -f "$container" >/dev/null
  container_created=false
  start
  for _ in {1..60}; do
    if docker exec "$container" pg_isready -U "$user" -d "$db" >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
  result="$(docker exec "$container" psql -X -v ON_ERROR_STOP=1 -U "$user" -d "$db" -Atc 'SELECT value FROM pg18_verification')"
  [[ "$result" == 42 ]] || { echo "FAIL $environment persistence" >&2; exit 1; }
  echo "PASS $environment fresh PostgreSQL 18 initialization and persistence"
  docker rm -f "$container" >/dev/null
  container_created=false
  docker volume rm "$volume" >/dev/null
  volume_created=false
done
