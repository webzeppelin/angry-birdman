#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
workflow="$root/.github/workflows/deploy-test.yml"
migration="$(sed -n '/- name: Run database migrations/,/- name: Verify period migration/p' "$workflow")"
runner="$(sed -n '/^  deploy:/,$p' "$workflow")"
verify="$(sed -n '/- name: Verify deployment/,/- name: Health check/p' "$workflow")"
backup="$(sed -n '/- name: Back up test databases/,/- name: Verify test database backups/p' "$workflow")"
backup_verify="$(sed -n '/- name: Verify test database backups/,/- name: Deploy frontend/p' "$workflow")"
frontend_deploy="$(sed -n '/- name: Deploy frontend/,/- name: Deploy API/p' "$workflow")"
api_deploy="$(sed -n '/- name: Deploy API/,/- name: Run database migrations/p' "$workflow")"
migration_verify="$(sed -n '/- name: Verify period migration/,/- name: Verify deployment/p' "$workflow")"
period_migration_test="$root/scripts/tests/period-completion-migration.sql"
backup_line="$(awk '$0 == "      - name: Back up test databases" {print NR; exit}' "$workflow")"
backup_verify_line="$(awk '$0 == "      - name: Verify test database backups" {print NR; exit}' "$workflow")"
frontend_line="$(awk '$0 == "      - name: Deploy frontend" {print NR; exit}' "$workflow")"
api_line="$(awk '$0 == "      - name: Deploy API" {print NR; exit}' "$workflow")"
migration_line="$(awk '$0 == "      - name: Run database migrations" {print NR; exit}' "$workflow")"
migration_verify_line="$(awk '$0 == "      - name: Verify period migration" {print NR; exit}' "$workflow")"

if [[ "$migration" != *'IMAGE_TAG=${{ env.DEPLOY_IMAGE_TAG }} docker compose'* ]]; then
  echo 'FAIL test migrations are not pinned to the deployment image' >&2
  exit 1
fi
if [[ "$frontend_deploy" != *'up -d --force-recreate --no-deps --pull never --wait --wait-timeout 180 frontend nginx'* ]] ||
   [[ "$frontend_deploy" == *' api'* ]] ||
   [[ "$api_deploy" != *'up -d --force-recreate --no-deps --pull never --wait --wait-timeout 180 api'* ]] ||
   [[ "$api_deploy" == *' frontend'* ]] ||
   [[ "$frontend_deploy $api_deploy" == *'--remove-orphans'* ]]; then
  echo 'FAIL test deployment does not replace frontend and API separately' >&2
  exit 1
fi
if [[ "$runner" != *'needs.build-and-push.outputs.api-digest'* ]] ||
   [[ "$runner" != *'needs.build-and-push.outputs.frontend-digest'* ]] ||
   [[ "$runner" != *'docker tag'* ]] ||
   [[ "$frontend_deploy $api_deploy" == *' pull api frontend'* ]] ||
   ! grep -q '^concurrency:' "$workflow"; then
  echo 'FAIL test deployment does not preserve immutable image identity' >&2
  exit 1
fi
if [[ "$runner" != *'for service in postgres valkey keycloak'* ]] ||
   [[ "$runner" != *'.State.Health.Status'* ]] ||
   [[ "$runner" != *'/health/ready'* ]] ||
   [[ "$verify" != *'.State.Health.Status'* ]]; then
  echo 'FAIL test deployment does not verify dependencies and API readiness' >&2
  exit 1
fi
if ! grep -q 'npm run test:postgres-config' "$root/.github/workflows/ci.yml"; then
  echo 'FAIL guard tests are not run by pull-request CI' >&2
  exit 1
fi
if [[ "$runner" != *'node --version'* ]] || [[ "$runner" != *'command -v node'* ]]; then
  echo 'FAIL test runner Node path and version are not checked' >&2
  exit 1
fi
if [[ -z "$backup_line" || -z "$frontend_line" || -z "$api_line" || -z "$migration_line" ]] ||
   [[ -z "$backup_verify_line" || -z "$migration_verify_line" ]] ||
   ! (( backup_line < backup_verify_line &&
        backup_verify_line < frontend_line &&
        frontend_line < api_line &&
        api_line < migration_line &&
        migration_line < migration_verify_line )); then
  echo 'FAIL test deployment must back up, deploy frontend and API, then migrate' >&2
  exit 1
fi
if [[ "$backup" != *'backup-test-server-db.sh'* ]] ||
   [[ "$backup_verify" != *'sha256sum -c'* ]] ||
   [[ "$backup_verify" != *'gzip -t'* ]] ||
   [[ "$backup_verify" != *'CREATE DATABASE'* ]] ||
   [[ "$backup_verify" != *'DROP DATABASE IF EXISTS'* ]]; then
  echo 'FAIL test deployment does not verify its database backups in isolated databases' >&2
  exit 1
fi
if [[ "$migration_verify" != *'period-completion-migration.sql'* ]] ||
   [[ "$migration_verify" != *'stats/months'* ]] ||
   [[ "$migration_verify" != *'stats/years'* ]]; then
  echo 'FAIL test deployment does not verify removed columns and period reads' >&2
  exit 1
fi
if [[ "$backup_verify" != *'export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}"'* ]] ||
   [[ "$migration_verify" != *'export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}"'* ]]; then
  echo 'FAIL test deployment does not authenticate in-container psql checks' >&2
  exit 1
fi
if [[ "$(cat "$period_migration_test")" != *'information_schema.columns'* ]] ||
   [[ "$(cat "$period_migration_test")" != *"'month_complete', 'year_complete'"* ]]; then
  echo 'FAIL period migration assertion does not check both removed columns' >&2
  exit 1
fi
echo 'PASS test deployment uses pinned images and scoped recreation'
