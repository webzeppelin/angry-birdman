# PostgreSQL 18 Upgrade Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to execute this
> operational plan. This document is for review, not authorization to change any
> database, merge a PR, push a tag, or deploy. Execute only after the owner
> approves the plan and the relevant maintenance window.

**Goal:** Upgrade each existing PostgreSQL 15 cluster, including its application
and Keycloak databases, to PostgreSQL 18 without losing data, progressing from
local development to the home test server to production.

**Architecture:** Use PostgreSQL 18 client tools to logically export the
quiesced PostgreSQL 15 cluster, including roles and every user database, then
restore into a fresh PostgreSQL 18 named volume. Keep the PostgreSQL 15 volume
and image unchanged for rollback. Configure each environment to opt in
independently so a test deployment cannot prematurely upgrade production.

**Tech stack:** PostgreSQL 15 and 18 official Alpine images, Docker Compose,
Prisma 7, Keycloak 26.8, GitHub Actions, and PuTTY MCP with Pageant.

**Sources:** The owner's request; the three Compose files and deployment
workflows in this repository;
[PostgreSQL upgrade documentation](https://www.postgresql.org/docs/18/upgrading.html);
[PostgreSQL 18 migration notes](https://www.postgresql.org/docs/18/release-18.html);
the
[official PostgreSQL image documentation](https://hub.docker.com/_/postgres);
[Keycloak supported configurations](https://www.keycloak.org/server/supported-configurations);
and
[Prisma 7 supported databases](https://www.prisma.io/docs/orm/v7/reference/supported-databases).

## Global Constraints

- Order: local, test, production. Each phase must pass its gate before the next.
- As of 2026-12-07, the current Keycloak supported configurations and the Prisma
  7 supported database list both include PostgreSQL 18. Recheck support for the
  exact deployed versions at execution time; if that cannot be confirmed, stop
  and report the gap before any server cutover. Vendor support does not replace
  the local and test-stage compatibility checks.
- Use `betterthanpi-auto` as `aford` and `www.angrybirdman.org` as `ec2-user`
  via PuTTY MCP, with Pageant enabled; never use password authentication.
  Commands requiring elevated privileges must use narrowly scoped `sudo -n`.
- Do not expose credentials, role password hashes, database contents, or
  environment files in chat, logs, commits, tickets, or shell history. Dumps and
  cluster globals include sensitive authentication information; protect them.
- Do not run `docker compose down -v`, `docker volume prune`,
  `npm run docker:clean`, destructive Prisma resets, or delete old volumes. Do
  not remove old backups or images during this project.
- Never point PostgreSQL 18 at the PostgreSQL 15 data directory. Never restore
  PostgreSQL 18 data into PostgreSQL 15 or pretend an 18-to-15 downgrade is
  supported.
- Keep backups and old volumes separate for each environment. Never transfer
  test or local data into production.
- Prevent all deployments, scheduled jobs, and external writers from running
  during each cutover and recovery. Confirm there are no other database clients
  before taking final dumps. Do not rely solely on stopping the API.
- Record image digests, exact commands, checks, durations, restore points, and
  decisions without recording secrets. Require a separate production go/no-go
  after the test gate, even if this plan is approved.

## Review Focus

1. **Data missed by an app-only backup:** preserve every non-template database,
   global roles, memberships, owners, ACLs, extensions, and settings; verify the
   local `angrybirdman_test` database as well as both requested DBs.
2. **Incorrect 18 volume layout:** verify the actual PostgreSQL 18 `PGDATA`
   resides in a new named volume mounted at `/var/lib/postgresql`; verify data
   remains after recreating the database container.
3. **Deployments racing the migration:** both workflows pull `main` and run
   Compose before the final deploy step. Keep unconverted servers on 15 until
   they are individually opted in; verify migrations cannot auto-recreate them
   against the wrong volume.
4. **Incomplete or false-positive restore:** restore the exact final dumps with
   strict error checking, compare inventories and meaningful counts, and
   rehearse rollback. Checksums by themselves do not establish restorability.
5. **Rollback after writes:** the old 15 volume becomes stale as soon as 18
   accepts writes. Recovery after that point needs an explicitly accepted data
   loss boundary or a separately designed and tested reverse migration.

## 1. Findings and Design Decisions

### Observed starting point

| Environment | Repository configuration                                 | Database volume                                                          | Status                                                                                                                                                                                            |
| ----------- | -------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local       | `docker-compose.yml`, plus `docker-compose.override.yml` | `angrybirdman-postgres-data`, mounted at `/var/lib/postgresql/data`      | Read-only inspection found PostgreSQL 15.14, `angrybirdman`, `keycloak`, and `angrybirdman_test`; all three use UTF-8 and `en_US.UTF-8`. Only `plpgsql` was found in their extension inventories. |
| Test        | `docker/docker-compose.test.yml`                         | `angrybirdman-test-postgres-data`, mounted at `/var/lib/postgresql/data` | Compose specifies 15; actual server state and the full database inventory are not yet verified. The guide names `angrybirdman_test` and `keycloak_test`.                                          |
| Production  | `docker/docker-compose.prod.yml`                         | `angrybirdman-prod-postgres-data`, mounted at `/var/lib/postgresql/data` | Compose and the owner's inventory specify 15; actual deployed state and full database inventory are not yet verified.                                                                             |

On 2026-12-07, read-only PuTTY MCP checks confirmed SSH access to `betterthanpi`
as `aford` and production as `ec2-user`, with Pageant enabled. Only host and
user identity were checked; remote database and deployment inventories remain
unverified. Recheck access and live state before execution. Names in
documentation or `.env` files are not proof that no additional databases or
clients exist.

For `plink_exec`, supply the saved session name as `host` and omit
`session_name`: `betterthanpi-auto` for test and `www.angrybirdman.org` for
production. In this environment, supplying both fields caused the extra host
argument to be interpreted as a remote command. Check stderr and the exit code
and use fail-fast commands rather than relying on the final command alone.

PR #25 changes the local image tag only. PR #26 changes the test and production
image tags only. Both propose `postgres:19-alpine` but leave the 15-era mount
unchanged and contain no data migration. **Do not merge either PR.** After the
18 upgrade is complete, close both PRs without merging, per the owner's request.
PostgreSQL 18 uses `/var/lib/postgresql/18/docker` by default and the image
declares `/var/lib/postgresql` as its volume. Changing only the tag cannot
upgrade PostgreSQL 15 data and may fail startup or leave storage misconfigured.

The standard server backup scripts dump the two configured databases
individually, not cluster-global roles or any additional databases. They remain
useful supplementary backups, not a sufficient migration alone. The original
`scripts/restore-test-server-db.sh` invoked `psql` without `ON_ERROR_STOP=1` and
permitted continuing after a failed checksum with `--yes`. Do not use the legacy
version as a migration success check. Test and production deployment workflows
pull `main`, run `prisma migrate deploy` through Compose, then recreate the
stack. A tag's app image SHA does not pin the Compose files pulled from `main`.

### Migration method

Use logical dump/restore rather than `pg_upgrade --link` or logical replication.
This is slower and requires a maintenance window, but it keeps the 15 volume
independent and avoids a custom image with both major versions. Local databases
are small; size and downtime on each remote host still need measurement. If a
rehearsal cannot fit the approved outage or storage budget, stop and propose a
separately reviewed migration method; do not silently switch to hard-link mode.

Use PostgreSQL 18 `pg_dump` and `pg_dumpall` against the 15 server. Capture
globals with `pg_dumpall --globals-only` and each non-template user database in
a custom-format archive with `pg_dump --format=custom --create`. Restore globals
with `psql -X -v ON_ERROR_STOP=1`, then each database with
`pg_restore --exit-on-error --create` against a maintenance database. Retain
ownership and ACLs; do not use `--no-owner` or `--no-acl`.

Initialize the isolated target with a **temporary bootstrap superuser name
confirmed absent from the source** and `POSTGRES_DB=postgres`; do not mount the
project's initialization scripts or start Keycloak/API against it. Restore the
source roles before databases, so its original bootstrap role does not collide
with the target bootstrap role. Preserve role password hashes and memberships
and test real password authentication. The temporary bootstrap role must not own
restored application objects. After authenticated access as the original
administrator has been independently proven, inspect target-created system
database/template ownership and other dependencies. Reassign them where safe,
then remove the bootstrap role only if no dependencies remain; otherwise lock
its login and document why it remains. Never expose it to clients or commit its
credentials.

Before using this recipe, inventory `postgres`, `template1`, tablespaces,
configuration, extensions, locale providers, encoding, database/role settings,
and database-level ACLs. If `postgres` or `template1` contains non-default
objects, if custom templates or external tablespaces exist, or if anything
cannot be reproduced without conflicts on the new cluster, **stop and add a
rehearsed preservation procedure** before proceeding. The standard `postgres`
and template databases already exist in the initialized target; blindly
restoring them with `--create` will conflict. Compare and preserve relevant
settings explicitly; logical dumps do not carry every server setting,
authentication rule, replication slot, or external file. PostgreSQL recommends
using the newer version's dump tools for a major-version upgrade.

PostgreSQL 18 enables data checksums by default on newly initialized clusters
and deprecates MD5 password authentication. Confirm target checksum settings and
authentication behavior during rehearsal, without weakening authentication.
Review the 16, 17, and 18 migration notes for SQL, extension, locale, and client
behavior changes, including PostgreSQL 18 `COPY` handling; test anything used by
the application or its maintenance scripts.

### Deployment strategy

Prepare a reviewed compatibility change before any server cutover:

- In all three Compose files, provide environment-selectable image, named volume
  name, and container mount path, defaulting to the current
  `postgres:15-alpine`, current 15 volume, and `/var/lib/postgresql/data`. Name
  the variables consistently and make the 18 choice a complete triplet: a tested
  pinned PostgreSQL 18 image/digest, a **new** environment-specific volume name,
  and `/var/lib/postgresql`.
- For example, use the existing `postgres_data` Compose volume key with a
  configurable `name`, and parameterize the target of its service mount. Retain
  Compose service name `postgres`, network aliases, health checks, database
  credentials, port exposure, and the project init script mount. The normal
  application container must not initialize a fresh empty database at cutover:
  pre-create, restore, and verify the selected 18 volume first.
- Validate the triplet for the local override and each server's actual
  `--env-file`. Resolve Compose configuration privately without printing
  interpolated secrets. Prove an environment with no overrides continues to use
  15 and its existing volume, and that 18 overrides use only the intended new
  volume. Implement and test a preflight guard for deployment workflows and
  documented startup commands that rejects partial or mismatched triplets;
  Compose interpolation alone does not enforce this invariant. Direct Compose
  invocations bypassing that guard must not be used for cutovers.
- Land this backward-compatible preparation separately; coordinate releases and
  deployment permissions so no unattended workflow or operator can pull or
  deploy a different change during a cutover. Do not merge the tag-only PRs.
  After all three environments are upgraded and verified, land a separate
  reviewed change setting safe 18 defaults and the correct mount. Close both
  PostgreSQL 19 PRs without merging after the 18 upgrade is complete; do not
  close them merely because this document exists.

This deployment strategy is a proposal to review, not a promise of zero
downtime. Runtime overrides must persist on each host across the workflow's
`git pull` and be available to both `compose run` and `compose up`. After
production succeeds, verify all default and override combinations explicitly,
including fresh installs and rollback.

## 2. Preparation and Rehearsal

**Files involved:** `docker-compose.yml`, `docker-compose.override.yml`,
`docker/docker-compose.test.yml`, `docker/docker-compose.prod.yml`,
`.github/workflows/deploy-test.yml`, `.github/workflows/deploy-prod.yml`,
`scripts/backup-{test-server,prod}-db.sh`, `scripts/restore-test-server-db.sh`,
and `docs/test-server-backup-and-restore.md`. Update directly affected setup and
recovery documentation as part of the execution change; do not store generated
secrets or dumps in the repository.

- [x] Recheck Keycloak/Prisma support, 15-to-18 migration notes for each
      intervening major version, current PR status, and image availability.
      Record the exact 18 Alpine patch/digest and architecture after testing. If
      support for the deployed versions cannot be confirmed, stop and report the
      gap before either server cutover.
- [x] Recheck PuTTY MCP connectivity, saved session host identity, and Pageant
      authentication; perform only read-only inventory initially. Stop if
      session or host identity differs from the owner's specification.
- [x] Read-only inventory on each host: actual deployment commit, image digest,
      database server version, Compose and override sources, Docker mount and
      volume names, all databases and owners, sizes, roles and memberships,
      extensions, locale/encoding, database grants, non-default settings,
      replication/tablespaces, active clients, disk capacity, and backup job
      schedule and retention. Record metadata only, not password hashes or data.
      Confirm the actual Docker daemon; on shared machines coordinate with other
      users and do not stop unrelated processes.
- [x] Calculate space for the retained 15 volume, new 18 volume, dumps, a
      separate rehearsal restore, and headroom on each actual backing
      filesystem. Measure dump/restore times in rehearsal. Block if space,
      maintenance window, tested off-host backup, or recovery point is
      insufficient.
- [x] Implement and test the backwards-compatible Compose triplets above. Run
      `docker compose config` checks privately for default and 18 combinations,
      and establish that normal workflows keep an unconverted server on 15.
      Confirm future deploys preserve the selected 18 volume and do not
      reinitialize it. Review workflow behavior for running migrations before
      the `up` step. No production tag or workflow dispatch yet.
- [x] Create and test a repeatable, strictly failing migration procedure in an
      isolated local network/container and new volume. Use a securely provided
      connection credential; do not put it in command arguments or logs. Capture
      globals and every user database with the 18 tools, checksums, exit status,
      and `pg_restore --list` validation. Restore globals and archives into a
      target with the distinct bootstrap role. Ensure the original
      role/passwords, ownership, grants, database creation settings, extensions,
      and `_prisma_migrations` history survive.
- [x] Inject a failed SQL statement and a bad archive/checksum in the isolated
      rehearsal: the run must stop nonzero and never report success. Verify
      missing roles, duplicate bootstrap roles, unavailable locale/extensions,
      or insufficient space also stop before cutover.
- [x] Compare source/target user database list and owners, schema and extension
      inventory, migration records, selected app and Keycloak table counts,
      sequence values, and representative rows without exposing personal data.
      Record the comparison method and baseline for use on each host.
- [x] Prove the restored 18 cluster survives container recreation with the named
      volume, validate authentication from the app and Keycloak, and rehearse
      rollback to the untouched 15 volume **before any 18 writes**. Run targeted
      application/Keycloak functional tests and `ANALYZE` on the restored
      databases. Confirm the normal backup procedure works on 18 and its output
      can be restored in an isolated 18 instance.

## 3. Local Development Cutover

- [x] Confirm the local Docker daemon and identify all active clients, including
      development servers, test runners, and the `angrybirdman_test` database.
      Notify/coordinate with other users of the shared environment. Schedule a
      local write freeze; preserve all three observed user databases and any
      additional databases found at execution.
- [x] With all writers stopped, capture fresh 18-client globals and per-database
      dumps from the 15 server, checksum them, verify archive readability, and
      retain a protected copy outside the database volume. Take supplementary
      normal app/Keycloak backups if useful. Keep the 15 image and volume.
- [x] Restore to the isolated, uniquely named 18 volume; perform all metadata,
      count, sequence, role, and schema comparisons from section 2. Fail closed
      on any restore error or missing database. Do not start the production
      service against an empty/unverified volume.
- [x] Switch only local Compose to the complete 18 triplet, restart the
      database, and confirm `SHOW server_version`, actual mount source, and
      health. Restart Keycloak and development services. Recreate PostgreSQL
      once and confirm all databases and representative records persist.
- [x] Verify owner, admin, and superadmin login, Keycloak realm/users,
      representative report reads and authenticated battle writes, API health,
      Prisma migration status, and targeted automated tests. Run tests only
      against a verified disposable test database; API tests may clean tables.
      Verify the app database is never the test target. Confirm backup and
      isolated 18 restore.
- [x] Confirm manual logout; the owner also verified logout manually.
- [x] Record results and the last safe rollback point. Stop on any failure; do
      not begin test-server cutover until local validation passes.

Local cutover status: PostgreSQL 18 is active and healthy on the new local
volume; the PostgreSQL 15 volume remains intact and the Compose rollback was
exercised before application writes. Keycloak health/realm discovery, Prisma
migration status, and the full API suite (136 tests) passed; the API suite used
and removed a fresh disposable PostgreSQL 18 database. An earlier test run
leaked one scheduler-generated battle and date update into the app database;
both were restored from the protected final snapshot, and post-recovery row and
sequence comparisons match that snapshot. The test setup now pins both database
URLs to the disposable test database, with a regression assertion for the
development-mode scheduler case. On 2026-12-08 the owner confirmed owner, admin,
and superadmin login, logout, creation of a battle, and viewing reports. API
health and database readiness returned HTTP 200 in an in-process check with the
scheduler disabled; Prisma migration status remained current. The isolated
rehearsal container is stopped; its volume is retained. The 15 volume predates
the owner's new battle, so reverting to it would lose subsequent writes. Local
validation is complete; do not begin §4 without a separately approved
test-server maintenance window.

## 4. Test Server Cutover

- [x] Re-inventory `betterthanpi` using PuTTY and reconcile actual deployed
      Compose, environment, runner, databases, backups, volumes, clients, and
      free space. Verify the test tag points to the intended commit but account
      for the workflow's separate `git pull origin main`. Require confirmed
      vendor support and an owner-approved test maintenance window.
- [x] Rehearse using a protected recent test backup in an isolated 18 target on
      the test host, without connecting it to live services. Confirm all
      metadata/functional checks, timing, rollback, and 18 backup/restore.
- [x] Block workflows, manual deploys, backup jobs and external clients for the
      maintenance window; stop API and Keycloak writers and drain existing
      sessions, leaving only authorized administrative access to PostgreSQL.
      Confirm no remaining writes. Capture fresh final globals and **all** user
      database archives, checksums, and secure off-host copies. Restore these
      exact final archives to the new isolated 18 volume.
- [x] Compare final source and target inventories and counts while frozen. Stop
      the 15 PostgreSQL container without deleting its volume, opt the test host
      into the complete 18 triplet, and start the restored volume as Compose
      service `postgres`. Verify actual version, volume/mount, and readiness
      before bringing Keycloak and API back.
- [x] Verify Keycloak discovery and login at `http://192.168.0.70:8000`,
      realm/user preservation, logout and admin access; validate app health,
      representative clan/battle reads, an authorized test write, and Prisma
      migration status. Recreate PostgreSQL and prove persistence. Trigger the
      approved `test-YYYY-MM-DD.#` deployment and verify workflow status, image
      SHA, 18 version, unchanged volume, app/auth flows, and a new backup with
      an isolated restore. Avoid destructive tests against real test data.
- [x] Resume scheduled jobs and deployments only after verification. Record
      observed outage, exact rollback boundary, and any issues. Obtain the
      owner's explicit production go/no-go after reporting test results.

Test cutover preflight, 2026-12-08: `betterthanpi` is still running PostgreSQL
15.17 with `angrybirdman_test` and `keycloak_test` on
`angrybirdman-test-postgres-data`. Its deployed commit is
`4fd9946dfeb1104918439adde4b7a4e55353fe4b`; its Compose file lacks the
selectable PostgreSQL triplet and its triplet guard is absent. GitHub `main` at
`e4317b3f50b76da30a30d2f61842297c2f45b55e` also lacks the selectable test
volume. Since the test deployment workflow pulls `main`, the compatibility
preparation must be reviewed and landed there before cutover. No merge or
deployment was performed.

The host reported 94 GiB free on the Docker backing filesystem, a 02:00 daily
backup schedule, and idle JDBC database connections. The deployed API contains
Prisma 7.10.1 and Keycloak is 26.8.2; the current vendor support lists include
PostgreSQL 18. These observations do not replace the remaining inventory, tested
off-host backup, rehearsal, deployment freeze, or final checks. No database or
service was changed; all test cutover items remain open.

The `test-2026-12-08.1` deployment failed before reaching the server: the
frontend image build selected Vite's deprecated esbuild minifier without the
esbuild dependency. The Vite configuration now selects its default minifier; the
frontend builder image was reproduced failing before the change and passed after
it. The original tag remains at the failed commit. The test server remains on
PostgreSQL 15; a successful deployment and the remaining cutover prerequisites
are still required.

On 2026-12-08, `test-2026-12-08.2` deployed commit
`cba4b806f0cf636d710011104a05f027bbe3c857` successfully. The test stack was
healthy, its HTTP health check returned 200, and the PostgreSQL 15 triplet guard
passed. PostgreSQL remained at 15.17 on the original test volume.

The cutover remains blocked: a tested, protected off-host backup destination was
not established. The scheduled backups found on the host are on the same
filesystem as Docker and contain only the two configured databases, not cluster
globals. A protected off-host recovery copy and isolated test-host rehearsal
must be verified before freezing writers or switching volumes. No cutover was
performed.

For deployment checks during the upgrade, set the repository Actions variable
`POSTGRES_UPGRADE_PRESERVE_IMAGES` to `true`. The test and production workflows
then skip image cleanup, preserving old images for recovery. Clear the variable
only after the upgrade's image-retention constraint no longer applies.

On 2026-12-08 the test server was cut over to PostgreSQL 18.7 using
`postgres:18.7-alpine3.25@sha256:28d7b78a525431923d3d0131e6c35b0daea76c6f05d764fecfadc72f6203e607`
and `angrybirdman-test-postgres-data-pg18:/var/lib/postgresql`. The original
`angrybirdman-test-postgres-data` volume and PostgreSQL 15 image remain.
`angrybirdman_test` and `keycloak_test` were restored along with globals; the
frozen source and restored target matched database and role metadata, table
counts, sequence values, and all-table row fingerprints.

The off-host rehearsal archive and final archive are in the private, ignored
`backups/test-postgresql-18-20261208` directory. Both were checksummed; the
off-host rehearsal archive was transferred back and restored on the test host.
The isolated rehearsal verified authentication, metadata, persistence, API and
Keycloak health, admin login/logout, a PostgreSQL 18 backup/restore, and a
PostgreSQL 15 restore. Its only live-source fingerprint difference was the
actively changing Keycloak JGroups heartbeat table. The final frozen snapshot
matched that table too. The temporary bootstrap role was locked with no password
after proving original administrator access.

Writers were frozen at 22:28:28 CST and the PG18 write boundary was 22:29:42
CST. Application health returned HTTP 200 before 22:30:43 CST, bounding the
observed outage to under 2 minutes 15 seconds. Before accepting writes, the
actual Compose service was switched back to the untouched 15 volume and then
forward again, with both databases verified at each step. The PG15 volume is now
stale: returning to it would lose PG18-era writes and requires the separate
decision described in section 6.

The original test backup script hung under the new SCRAM local authentication.
It was fixed to use the container's existing credential without a password
argument, with regression tests and an explicit failure on missing credentials.
New post-cutover and post-deployment backups were checksummed and restored into
isolated PG18 databases; the failed partial backup was retained with an
`.incomplete` suffix. The original backup cron was restored exactly.

Ruling: the approved tag's post-cutover rerun was cancelled before deployment
because its workflow deletes old images. A guarded `workflow_dispatch` from the
same working branch instead deployed commit
`e622135192d7959a900c199fca2cb3f20aafad6d` successfully with image cleanup
skipped. The tag `test-2026-12-08.2` remains at the earlier commit; application
images are pinned to the dispatch commit. If the workflow-dispatch path differs
from a future tag deployment, the latter still needs its own verification while
image retention is enabled.

Post-deployment service health, Keycloak discovery and admin login/logout,
public clan/battle reads, and Prisma migration status passed. On 2026-12-12, the
owner confirmed all remaining test validation, including manual
owner/admin/superadmin application login, an authorized application write, and
the tag-deployment validation, was completed.

On 2026-12-12, the test server's six services were healthy and PostgreSQL 18.7
was using the expected `angrybirdman-test-postgres-data-pg18` volume. The daily
backup runs at 02:00 local time (CST); its latest log reported success and both
archives from that run passed their SHA-256 and gzip checks. The protected
off-host rehearsal and final migration archives also passed their recorded
checksums. This check did not repeat the isolated restore already documented
above.

The test backup job had the default 30-day retention, with four backup files
already older than 29 days. To preserve backups during the observation period,
its schedule was retained and `--keep 36500` was added. The original and
installed test-host crontabs are stored privately under
`/opt/angrybirdman/backups/pg18-retention-20261212/`. This path is on the test
host, separate from the identically named production directory.

## 5. Production Cutover

The checklist below is the original execution checklist. Unchecked items are not
proof that work was skipped: individual evidence for the entire item was not
retained in the plan. The verified cutover record follows the checklist. Do not
repeat a cutover or destructive verification to fill a historical gap.

- [ ] Re-inventory `www.angrybirdman.org` via the specified PuTTY session,
      reconcile `/opt/angrybirdman` with the deployed state, and verify
      versions, volume, actual database names, backups, cron, writable clients,
      available capacity, and image digests. Recheck vendor support for the
      versions actually deployed before the cutover.
- [ ] Schedule and announce a maintenance window based on measured test timing
      plus margin. Confirm a tested, protected off-host backup and recovery
      procedure. Rehearse a recent **production** backup only on a securely
      isolated production-side 18 target, never on test/local or a public port;
      destroy nothing and stop if confidentiality or storage cannot be assured.
- [ ] Block competing deployments, scheduled tasks, and external writers. Stop
      app and Keycloak writers, drain sessions, and capture fresh final globals
      plus all databases using the same tested procedure. Verify checksums,
      archive readability, independent secure copy, and restore the exact final
      dumps to the isolated 18 volume. Compare inventory, roles/ACLs,
      migrations, counts, and sequences while writes are frozen.
- [ ] Keep the 15 volume untouched. Stop its container, persist the complete
      production 18 triplet, and start the restored volume through the normal
      `postgres` service. Confirm `server_version`, persistent mount, and
      readiness before starting Keycloak and API.
- [ ] Verify `https://www.angrybirdman.org/health`, Keycloak discovery and login
      through `https://www.angrybirdman.org:8443`, realm/admin access, logout,
      clan/battle reads, and an owner-approved reversible write. Check Prisma
      migration status, service logs and health, and PostgreSQL `ANALYZE`.
      Recreate PostgreSQL and recheck persistence. Trigger the approved
      `prod-YYYY-MM-DD.#` deployment and verify workflow success, actual version
      and volume, production URLs, and end-to-end auth.
- [ ] Run and verify the normal production backup and restore it to a secure
      isolated 18 target; ensure backup scheduling and monitoring resume.
      Observe the stack for the agreed interval. Keep the old 15 volume and
      backups until the owner authorizes a later retention/cleanup decision.

Production status, 2026-12-12: the owner reports that the PostgreSQL 18 cutover
is complete and that they and others have verified that the deployed system is
working correctly. The owner's operational confirmation does not document the
individual backup, restore, timing, and inventory details in the checklist
above.

The `prod-2026-12-12.1` deployment started the services successfully but
reported a false failure because its status check expected `running` in Compose
table output. The corrected `prod-2026-12-12.2` deployment of commit `df8eb76`
completed successfully. All six services were healthy, the API health and
Keycloak discovery endpoints returned HTTP 200, no Prisma migrations were
pending, and image cleanup was skipped. PostgreSQL remained at 18.7 on
`angrybirdman-prod-postgres-data-pg18:/var/lib/postgresql`.

Additional cutover evidence recovered from the 2026-12-09 execution record:
production started at PostgreSQL 15.17 with the application and Keycloak
databases. An off-host, checksummed backup was restored into an isolated
PostgreSQL 18.7 rehearsal target, and the original administrator authenticated
with SCRAM. The execution summary reported that the frozen final restore matched
application and Keycloak tables, sequence state, database owners and ACLs,
roles, and extensions. Its historical table counts, 32 and 202, do not match the
respective current inventories of 16 and 101; the original counts could not be
independently reconciled. After cutover, normal application and Keycloak backups
were restored in an isolated 18.7 target with SQL errors treated as failures;
the production deployment workflow was re-enabled.

Protected off-host copies are in `backups/prod-postgresql-18-20261209/`,
`backups/prod-postgresql-18-20261209-final/`, and
`backups/prod-postgresql-18-20261209-postcutover/`. Their recorded checksums
were rechecked on 2026-12-12. These archives contain sensitive database and role
information and must remain access-restricted. The normal database backups are
not substitutes for cluster-global backups.

The exact production maintenance duration and 18 write-acceptance time were not
recovered from the available record; the 15 volume became stale when 18 accepted
writes.

On 2026-12-12, a subsequent production check confirmed that cron was active and
scheduled the production backup for 02:00 UTC daily. The backup log recorded
success at 02:00:06 UTC; both database archives from that run passed their
SHA-256 checks. Both were restored with `ON_ERROR_STOP` on a separate,
network-isolated PostgreSQL 18.7 instance on the production host. The restored
application and Keycloak table inventories matched the live inventories (16 and
101 tables), and three Prisma migration records were present. This does not
compare changing live row contents to the earlier backup.

The production backup job previously used its default 30-day retention; two
backups were already older than 29 days and could have been removed at the next
run. To honor the retention hold, the job's schedule was preserved and its
invocation was changed to `--keep 36500`. The original and installed crontabs
are stored privately under `/opt/angrybirdman/backups/pg18-retention-20261212/`.
This is a temporary retention extension, not a replacement for the owner's
eventual policy.

After verification, all six production services reported healthy, and the public
health and Keycloak discovery endpoints returned HTTP 200. These Docker health
checks do not prove that independent alerting is configured. No local monitoring
agent or monitoring-related service-account cron entry was visible, and the
host's AWS credentials were denied access to list CloudWatch alarms. An
authorized operator must separately confirm the intended alerting or document
its absence.

The verification container and volume `angrybirdman-prod-pg18-verify-20261212`
are retained; the container is stopped, network-isolated, and has no published
ports. Its volume contains production data. The earlier isolated rehearsal
containers `angrybirdman-prod-pg18-rehearsal` and
`angrybirdman-prod-pg18-backup-restore` were also left untouched; both were
still running without network access. Include these containers and their
associated volumes in the owner's later cleanup decision.

## 6. Failure and Rollback

1. **Before 18 accepts application or Keycloak writes:** keep traffic and
   writers stopped; stop the 18 container, restore the complete 15 triplet and
   previous deployment config, start PostgreSQL 15 against the untouched 15
   volume, then restore Keycloak and app services. Verify version, mounts,
   login, API and representative data before ending maintenance. Investigate
   without deleting either volume.
2. **After 18 accepts writes:** stop traffic and writers. The old 15 volume
   lacks all 18-era changes, including possible Keycloak session updates. Record
   the exact cutoff and assess affected writes. Do not simply switch back or use
   an 18 dump as a 15 restore. Obtain the owner's explicit decision on
   acceptable loss, or design and rehearse a reverse export/reconciliation
   procedure separately. Never silently discard accepted data.
3. If any dump, restore, checksum, validation, deployment, or authentication
   check fails, stop that phase, retain diagnostics securely, and do not advance
   to the next environment. Do not delete the previous volume as a way to force
   startup.

## 7. Completion

The defaults change was merged into `main` in PR #48. The owner confirmed on
2026-12-21 that production alerting is not configured and is outside this
upgrade's scope.

- [x] Review and, on merge, land safe PostgreSQL 18 defaults following owner
      validation, a clean-install check and ordinary tag deployment. Verify
      retained rollback overrides remain usable.
- [x] Update deployment, backup/restore, and development documentation to match
      actual image, mount, volume and recovery procedures. Address legacy
      restore-script false success before recommending it for recovery.
- [x] Record version/digest, databases preserved, completed checks, backup
      locations (not contents), the known rollback boundary, and remaining
      risks. Exact production timing is unavailable as noted in section 5. PR
      #25 and PR #26 have already been closed without merging.
- [x] Verify the production backup schedule, recent backup, Docker health
      checks, and an isolated restore.
- [x] Document the absence of independent production alerts based on the owner's
      2026-12-21 confirmation; alerting is deferred outside this upgrade.
- [x] Check the test server's backup schedule, recent backups and retention;
      preserve its backups through the observation period.

Completion validation, 2026-12-12: the normal production tag deployment
`prod-2026-12-12.2` succeeded. The pinned PostgreSQL 18 image is
`postgres:18.7-alpine3.25@sha256:28d7b78a525431923d3d0131e6c35b0daea76c6f05d764fecfadc72f6203e607`.
Local, test and production default triplets, explicit 15 and 18 triplets, and
partial/mismatched rejection were exercised without switching a live service
back to 15. An isolated fresh initialization using each environment's database
and user names with disposable passwords created both databases and application
extensions, and data survived container recreation. The fresh-install test
exposed initialization scripts that assumed the application user and database
were both named `angrybirdman`; those scripts now use the configured database
and a maintenance database.

## 8. Retention and Cleanup

The following was the observation-period procedure. The owner authorized test
and production cleanup on 2026-12-21; the resulting actions and remaining local
assets are recorded below. Never run `docker compose down -v`, a volume prune,
or `npm run docker:clean` as upgrade cleanup. The image-retention variable
controls deployment image cleanup, not backup retention.

The original decision procedure was:

1. Recheck production and test backup schedules and monitoring, recent
   successful backups, protected off-host copies, and a recent isolated restore
   before deciding whether the recovery evidence is sufficient.
2. Inventory the exact 15 and 18 volume names, retained images and backup sets
   on each host. Confirm the active 18 volume, the last usable recovery points,
   any retention obligations, and the loss of 18-era writes if the old 15 volume
   is used. Record a separate decision for each environment and asset.
3. Only with explicit owner authorization and a reviewed, targeted procedure,
   remove the specific obsolete assets approved for removal. Never remove an
   active 18 volume or use a blanket prune. Retain all other backups and images
   according to the agreed retention policy.
4. Separately decide whether to clear `POSTGRES_UPGRADE_PRESERVE_IMAGES`,
   recognizing that the next deployments may delete old images. Explicit 18
   triplets should remain in place while the corresponding 15 volumes remain;
   the startup guard intentionally requires them when an old volume exists.
5. Choose the test and production backup retention policies and update only the
   respective backup cron entries. On each host, compare the current crontab
   with its privately retained original and hold versions first; do not blindly
   replace the whole crontab and discard unrelated later changes. Verify each
   schedule, retention option, and next backup afterward.

### Server closeout, 2026-12-21

- The owner authorized cleanup of both servers and confirmed production alerting
  is not currently configured and is not part of the Lightsail account. Setting
  up alerting is deferred outside this upgrade.
- The latest scheduled application and Keycloak backups on each server passed
  checksum and gzip checks and were restored with `ON_ERROR_STOP=1` to separate
  PostgreSQL 18 containers with no network. Both restored application databases
  had 16 tables and three Prisma migration records; both restored Keycloak
  databases had 101 tables, matching the corresponding live inventories. Roles
  needed for the restore were recreated from the live role inventory; this test
  did not restore cluster-global role credentials. The temporary containers and
  their volumes were removed afterward.
- Checksums for the protected off-host test migration archives and production
  migration and post-cutover backups passed. Those archives remain in place.
  Fresh manual backups also succeeded and passed checksum and gzip checks on
  both servers; those runs used `--keep 36500` to avoid an immediate 30-day
  purge.
- Removed the unused test and production PostgreSQL 15 volumes and the
  test-server rehearsal volumes. Removed the three isolated production
  rehearsal/restore/verification containers and their volumes, and the unused
  production PostgreSQL 15 image. The test PostgreSQL 15 image remains because
  an unrelated stopped container references it. No active PostgreSQL 18 volume
  was removed.
- Restored the original service-account crontabs after comparing them with the
  saved hold and original versions. Backups run daily at 02:00 local time on
  test and 02:00 UTC on production, using the scripts' 30-day default. Future
  scheduled runs can remove older matching archives, including those in
  subdirectories of the backup directory.
- Removed `POSTGRES_UPGRADE_PRESERVE_IMAGES`, re-enabling the workflows'
  ordinary image cleanup on future deployments. Removed the now-redundant
  explicit PostgreSQL 18 triplets from the two server environment files after
  validating that the default triplets select the existing 18 volumes. Both
  guards passed again after the change; no service recreation was needed.
- Local development's PostgreSQL 15 volume, image, and rehearsal resources were
  outside the owner's server-cleanup authorization and were left intact. The
  former server PostgreSQL 15 volumes can no longer be used for rollback; the
  retained migration archives predate subsequent PostgreSQL 18 writes.
