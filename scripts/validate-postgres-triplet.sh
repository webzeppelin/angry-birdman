#!/usr/bin/env bash
set -euo pipefail

error() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 1
}

source "$(dirname "${BASH_SOURCE[0]}")/compose-version.sh"

if (($# < 1)); then
  error "usage: $0 local|test|prod [--env-file FILE]"
fi

environment="$1"
shift

case "$environment" in
  local)
    compose_command=(docker compose)
    default_volume=angrybirdman-postgres-data
    upgraded_volume=angrybirdman-postgres-data-pg18
    ;;
  test)
    compose_command=(docker compose -f docker/docker-compose.test.yml)
    default_volume=angrybirdman-test-postgres-data
    upgraded_volume=angrybirdman-test-postgres-data-pg18
    ;;
  prod)
    compose_command=(docker compose -f docker/docker-compose.prod.yml)
    default_volume=angrybirdman-prod-postgres-data
    upgraded_volume=angrybirdman-prod-postgres-data-pg18
    ;;
  *)
    error "environment must be local, test, or prod"
    ;;
esac

while (($#)); do
  case "$1" in
    --env-file)
      (($# >= 2)) || error "--env-file requires a path"
      compose_command+=(--env-file "$2")
      shift 2
      ;;
    *)
      error "unsupported argument: $1"
      ;;
  esac
done

compose_version="$("${compose_command[@]}" version --short)"
if ! compose_version_supported "$compose_version"; then
  error "Docker Compose 2.28.0 or newer is required (found $compose_version)"
fi

provided_count="$("${compose_command[@]}" config --environment |
  awk -F= '
    $1 == "POSTGRES_IMAGE" || $1 == "POSTGRES_VOLUME_NAME" || $1 == "POSTGRES_DATA_MOUNT" {
      if (!seen[$1]++) {
        count++
      }
    }
    END { print count + 0 }
  ')"

if ((provided_count != 0 && provided_count != 3)); then
  error "POSTGRES_IMAGE, POSTGRES_VOLUME_NAME, and POSTGRES_DATA_MOUNT must be set together for $environment"
fi

if ((provided_count == 0)); then
  volumes="$(docker volume ls --format '{{.Name}}')" ||
    error "cannot inspect Docker volumes for $environment"
  if grep -Fxq -- "$default_volume" <<<"$volumes"; then
    error "retained PostgreSQL 15 volume detected; explicitly select a verified complete PostgreSQL triplet for $environment"
  fi
fi

resolved="$("${compose_command[@]}" config --format json |
  jq -er '
    [
      .services.postgres.image,
      .volumes.postgres_data.name,
      ([
        .services.postgres.volumes[]
        | select(.type == "volume" and .source == "postgres_data")
        | .target
      ] | if length == 1 then .[0] else error("expected one PostgreSQL data volume") end)
    ]
    | @tsv
  ')"

IFS=$'\t' read -r image volume mount <<<"$resolved"
postgres15_image=postgres:15-alpine
postgres15_mount=/var/lib/postgresql/data
postgres18_image='postgres:18.7-alpine3.25@sha256:28d7b78a525431923d3d0131e6c35b0daea76c6f05d764fecfadc72f6203e607'
postgres18_mount=/var/lib/postgresql

if [[ "$image" == "$postgres15_image" &&
  "$volume" == "$default_volume" &&
  "$mount" == "$postgres15_mount" ]]; then
  printf 'PostgreSQL 15 Compose triplet validated for %s\n' "$environment"
elif [[ "$image" == "$postgres18_image" &&
  "$volume" == "$upgraded_volume" &&
  "$mount" == "$postgres18_mount" ]]; then
  printf 'Pinned PostgreSQL 18 Compose triplet validated for %s\n' "$environment"
else
  error "PostgreSQL image, volume, and mount must match a supported complete triplet for $environment"
fi
