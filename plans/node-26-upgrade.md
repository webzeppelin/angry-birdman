# Node.js 26.15.1 Upgrade Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to execute this plan.
> This plan is for owner review; committing it does not authorize implementation
> or deployment. Stop and provide instructions if a required action needs owner
> access or a decision.

**Goal:** Upgrade the local development and test environments to Node.js
26.15.1, and set 26.15.1 as the project-wide minimum.

**Architecture:** Pin the project's development selector, CI and container build
images to 26.15.1, while declaring `>=26.15.1` as the supported minimum. Upgrade
the local development user and the test host's application users independently,
retaining their previous runtimes for rollback. Validate locally before
deploying the exact reviewed application images to the test server. Production
already runs Node 26.15.1 and is not deployed by this plan.

**Tech stack:** Node.js 26.15.1, npm workspaces, nvm, Docker Compose, GitHub
Actions, PostgreSQL, Prisma and PuTTY/Pageant.

**Spec:** The owner's Node 26.15.1 request and
[`specs/high-level-spec.md`](../specs/high-level-spec.md); update the directly
related runtime requirements in `specs/technology-plan.md` during execution.

## Global Constraints

- Execution is on hold until the owner reviews and separately authorizes this
  plan. Work from an isolated branch; do not commit implementation directly to
  `main` or deploy until the relevant changes are reviewed and merged.
- The minimum is `>=26.15.1`; 26.15.0 and lower, including Node 24, must be
  rejected. Exact environment and image target: 26.15.1. Use normal semver
  prerelease semantics and report malformed versions as errors.
- Do not merge or modify Dependabot PR #55 as part of this plan. Re-evaluate it
  separately after the Node changes land and the owner requests it.
- Do not deploy to production, update its host, change its volumes or databases,
  or trigger a production release. Pinning the shared Dockerfiles also changes
  future production builds; the currently running production containers remain
  untouched.
- Preserve existing user changes, backups, images, database volumes and
  credentials. Never use a volume prune, `docker compose down -v`, a Prisma
  reset, or a broad image cleanup. Do not print secrets or environment files.
- API tests delete database rows. Run them only against a newly created,
  explicitly identified disposable database isolated from all existing local,
  test and production databases; verify the target before running them.
- Use PuTTY saved session `betterthanpi-auto` as `aford`, with Pageant; use
  narrowly scoped `sudo -n` only where necessary. If required access is
  unavailable, stop and give the owner the exact safe action needed.
- Proceed local → test only after each preceding gate passes. Stop on failure,
  preserve evidence and rollback assets, and do not claim success from a green
  workflow alone.

## Starting Evidence

| Environment              | Observed state                                                                                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Local development        | Node `v24.11.0` under `/home/aford/.nvm`; tracked `.nvmrc` is `24.11.0`.                                                                                                 |
| Test host                | `node` resolves to root-owned `/usr/bin/nsolid`, provided by `nsolid 24.22.3-ns6.3.10`. The test Actions runner service runs as `angrybirdman`; the SSH user is `aford`. |
| Test API container       | Node `v26.15.1`, application image at commit `5482462`.                                                                                                                  |
| Production API container | Node `v26.15.1`; no host Node was found on the inspected user's PATH.                                                                                                    |
| Build configuration      | API builder and runtime, and frontend builder, use floating `node:26-alpine`; CI and deployment validation use Node 24.                                                  |

These are observations from 2026-12-21, not guarantees about later state.
`node:26.15.1-alpine` was available at multi-platform index digest
`sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33`;
recheck the registry and required architectures before pinning it. Node 26 is
listed as LTS by the
[Node.js release schedule](https://nodejs.org/en/about/previous-releases).

## Review Focus

1. **Version boundary:** verify 26.15.0 is rejected; 26.15.1, 26.16.0 and 27.0.0
   are accepted. Reject malformed versions and prereleases that do not satisfy
   `>=26.15.1`.
2. **Different users and shells:** test the local shell, test SSH user,
   `angrybirdman` service account, and a real runner job; do not infer one
   user's PATH from another's.
3. **Shared host binary:** `/usr/bin/node` belongs to N|Solid. Preserve it and
   other host users' PATHs; never remove or replace the package to upgrade this
   application.
4. **Moving image tags and deployment races:** verify the digest and runtime
   version of the exact images and ensure migrations and deployment use the
   intended SHA. Keep rollback images and prevent concurrent deployments.
5. **False-positive health or destructive tests:** test dependency-backed API,
   frontend and authentication flows; never point the API suite at a database
   containing useful data.

## Task 1: Inventory and Prepare Rollback

**Files to inspect:** `.nvmrc`, `package.json`, `package-lock.json`,
`docker/Dockerfile.api`, `docker/Dockerfile.frontend`,
`.github/workflows/{ci,deploy-test,deploy-prod}.yml`,
`scripts/{install-dev,build-all,check-ready}.sh`,
`docker/docker-compose.test.yml`, and `scripts/rollback-test.sh`.

- [x] Recheck local and test runtime versions, executable paths, architecture,
      Git state, test runner identity and service configuration, available disk
      space, running services, and active image IDs/tags. Do not expose secrets.
- [x] Identify all consumers of the system N|Solid installation and how login
      and noninteractive shells obtain PATH. Keep `/usr/bin/node` and the
      N|Solid package intact; scope the replacement Node to the `aford` and
      `angrybirdman` application environments. If that cannot meet the desired
      test-host behavior without affecting another service, stop and report it.
- [x] Record local nvm default and aliases, the test runner's original
      environment and service configuration, current test image IDs, test
      deployment SHA, and a non-destructive rollback procedure. Verify the
      existing images remain available or can be pulled by immutable digest.
- [x] Check the most recent test backups and deployment status, confirm that no
      other deployment is running, and retain the prior images. The test
      workflow's image cleanup is enabled unless
      `POSTGRES_UPGRADE_PRESERVE_IMAGES=true`; ensure retention is enabled for
      the rollout and restore the prior variable state only after validation.
- [x] Verify the official Node 26.15.1 distribution and image support both
      relevant architectures. Verify checksums/signatures of downloaded Node
      binaries through the official release process before installation.
- [x] Install 26.15.1 alongside the current local nvm version for isolated
      validation in Task 2; do not change the local default until Task 3.

## Task 2: Update and Validate the Project Contract

**Files to modify:** `.nvmrc`, `package.json`, `package-lock.json`,
`docker/Dockerfile.api`, `docker/Dockerfile.frontend`,
`.github/workflows/ci.yml`, `.github/workflows/deploy-test.yml`,
`.github/workflows/deploy-prod.yml`, the three prerequisite scripts identified
above, and their directly related documentation and tests.

- [x] Add focused automated tests for the five version cases in Review Focus 1
      and for the three scripts' handling of a missing Node executable. Run them
      first and observe the expected failures.
- [x] Set `.nvmrc` to `26.15.1`; set the root manifest's Node engine and its
      root lockfile entry to `>=26.15.1`. Preserve unrelated lockfile metadata.
      Keep npm's existing declared minimum unless compatibility testing proves
      it must change.
- [x] Reuse one version-checking mechanism for `install-dev.sh`, `build-all.sh`,
      and `check-ready.sh`; enforce the full minimum rather than only the major
      version, fail explicitly, and print actionable errors. Run the new
      boundary and missing-executable tests.
- [x] Pin the API builder and runtime and frontend builder to the verified
      26.15.1 image and digest. Set all CI and deployment-workflow Node
      validation jobs to the exact minimum `26.15.1`, so CI tests the floor
      rather than a floating newer patch.
- [x] Update current runtime guidance in `README.md`,
      `docs/new-developer-guide.md`, `api/README.md`,
      `api/docs/GETTING-STARTED.md`, `database/README.md`, `scripts/README.md`,
      and `specs/technology-plan.md`. Update relevant current deployment
      examples in `specs/deployment-test.md` and
      `specs/prisma-project-strategy.md`; leave historical implementation logs
      and historical plans intact.
- [x] Review the test deployment workflow before using it: its migration step
      currently does not set the workflow's `IMAGE_TAG`, and deployment
      force-recreates all services. Make the smallest tested changes needed to
      ensure the intended SHA image is used for migrations, avoid unrelated
      database/identity service recreation, and preserve rollback images.
      Include a non-secret runner PATH/version check in that workflow so a real
      self-hosted job can verify the service account's environment.
- [x] Run the focused tests, PostgreSQL configuration/deployment guard tests,
      lint, formatting, type-checking, common and frontend tests, and build
      under Node 26.15.1. Run API tests only against the verified disposable
      database. Build both Docker images and verify their versions, platform,
      startup and application health; the final frontend image is nginx, so
      verify Node in its builder stage rather than expecting it in the runtime.
- [x] Inspect and document audit output independently: the existing security
      audit workflow uses `continue-on-error` and previously reported high
      findings despite a green job. Report existing findings and investigate any
      newly introduced findings.
- [x] Review the complete diff, open a focused implementation PR, and wait for
      all relevant CI checks. Merge only the reviewed, passing change.

## Task 3: Upgrade Local Development

- [x] Install official Node 26.15.1 using the existing local nvm installation;
      keep 24.11.0 installed. Set the development default and `.nvmrc` use as
      appropriate, without modifying other users' shells.
- [x] Verify a new interactive shell and the project shell report
      `node --version` as `v26.15.1`, with a compatible npm. Refresh project
      dependencies using the merged lockfile, regenerate Prisma client, and
      check that the tracked worktree is clean.
- [x] Repeat the targeted and integration checks from Task 2, using only the
      disposable API-test database. Verify local PostgreSQL, Keycloak and Valkey
      remain healthy; do not recreate or migrate them just for Node.
- [x] If the local gate fails, restore the recorded nvm default, report the
      failure, and do not proceed to the test server.

## Task 4: Upgrade and Validate the Test Environment

- [x] Confirm Task 3 passed and recheck test host, runner, backups, rollback
      image and deployment concurrency. Do not deploy if a prerequisite fails.
- [x] Install the verified Node 26.15.1 distribution in a versioned location
      scoped to the application, not over `/usr/bin/node`. Configure the `aford`
      development shell and the `angrybirdman` runner's environment to select
      it; preserve the exact previous configuration for rollback. Restart only
      the runner service if its configuration requires it.
- [x] Verify fresh interactive and noninteractive shells for both accounts
      resolve the intended executable and report `v26.15.1`. Run a real
      self-hosted Actions job that reports its Node path/version and confirm the
      runner returns online; verify unrelated services still run.
- [x] Deploy the reviewed merged SHA via the corrected test workflow. Before
      deployment, confirm that migrations use the same SHA image and that the
      PostgreSQL triplet guard selects the existing test volume. Watch the full
      workflow and inspect errors, not just its final status.
- [x] Verify the running API reports `v26.15.1`, the API and frontend image IDs
      match the intended build, all six test services are healthy, and HTTP
      health, representative read-only API/frontend and Keycloak discovery and
      login/logout checks succeed. Confirm database volume identity and backup
      schedule have not changed. Record the SHA, image IDs and results.
- [x] On failure, stop the rollout; restore the recorded runner/shell
      configuration and previous test app images using the verified rollback
      procedure. Do not restore or reset databases unless a separate recovery
      decision requires it. Confirm health and report the remaining issue.

## Completion

- [x] Confirm local and test environments use Node 26.15.1 as specified, the
      project enforces `>=26.15.1`, all relevant tests and checks passed, and
      production was not deployed or modified.
- [x] Record results and any skipped checks without secrets; preserve rollback
      assets until the owner approves their removal. Restore the prior
      image-retention variable state after successful test validation.

## Execution Results

- On 2026-12-22, implementation PR #59 was merged and test deployment
  [51059833747](https://github.com/webzeppelin/angry-birdman/actions/runs/51059833747)
  deployed commit `cd5d21935965ebef29728023cd057d43b73a3646`.
- Local development, both test application accounts and the self-hosted runner
  use Node 26.15.1. The test API container also reports 26.15.1; the shared
  system N|Solid installation was left unchanged.
- Local tests passed: API 136, common 288, frontend 37; four frontend tests were
  skipped. Lint, formatting, type checks, builds, image checks and test
  deployment health checks passed. The owner confirmed sign-in and sign-out with
  two test accounts. The existing npm audit reports six high findings.
- PostgreSQL retained volume `angrybirdman-test-postgres-data-pg18`; no
  migrations were pending and the backup schedule was unchanged. All six test
  services were healthy. Production was not deployed or modified.
- The original test API and frontend images are preserved under local tags
  `angrybirdman-node26-rollback-api:548246201b1f` and
  `angrybirdman-node26-rollback-frontend:548246201b1f`. Original test shell and
  runner configuration is retained under
  `/opt/angrybirdman-node/rollback-20261222`. The image-retention variable was
  restored to its prior absent state.
