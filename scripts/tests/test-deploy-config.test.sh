#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
workflow="$root/.github/workflows/deploy-test.yml"
migration="$(sed -n '/- name: Run database migrations/,/- name: Deploy with Docker Compose/p' "$workflow")"
deploy="$(sed -n '/- name: Deploy with Docker Compose/,/- name: Verify deployment/p' "$workflow")"
runner="$(sed -n '/^  deploy:/,$p' "$workflow")"
verify="$(sed -n '/- name: Verify deployment/,/- name: Health check/p' "$workflow")"

if [[ "$migration" != *'IMAGE_TAG=${{ env.DEPLOY_IMAGE_TAG }} docker compose'* ]]; then
  echo 'FAIL test migrations are not pinned to the deployment image' >&2
  exit 1
fi
if [[ "$deploy" != *'up -d --force-recreate --no-deps --pull never --wait --wait-timeout 180 api frontend nginx'* ]] ||
   [[ "$deploy" == *'--remove-orphans'* ]]; then
  echo 'FAIL test deployment may recreate unrelated services' >&2
  exit 1
fi
if [[ "$runner" != *'needs.build-and-push.outputs.api-digest'* ]] ||
   [[ "$runner" != *'needs.build-and-push.outputs.frontend-digest'* ]] ||
   [[ "$runner" != *'docker tag'* ]] ||
   [[ "$deploy" == *' pull api frontend'* ]] ||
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
echo 'PASS test deployment uses pinned images and scoped recreation'
