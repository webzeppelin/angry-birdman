# Remove Period Completion Implementation Plan

> **For agentic workers:** Use the approved execution approach after review. Do
> not start implementation or commit this plan until the user authorizes it.
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** Remove the unused month/year completion feature without changing
statistics calculations or period navigation.

**Architecture:** Remove completion controls and state from the frontend and
API, then remove the stored flags with a forward-only Prisma migration. Keep the
existing summary and recalculation paths, including their audit logging,
independent of period completion.

**Tech stack:** React, React Query, TypeScript, Fastify, Prisma, PostgreSQL,
Vitest.

**Specification:** `specs/high-level-spec.md` and `specs/epics-and-stories.md`;
update their completion requirements as part of this change. This plan is the
proposed design for review.

## Global constraints

- Do not preserve the values of `month_complete` or `year_complete`; do preserve
  all other summary, battle, player, and audit data.
- Remove the completion endpoints and completion fields from API responses
  rather than retaining compatibility placeholders. Existing clients consuming
  these fields or endpoints must upgrade together.
- Keep monthly/yearly calculations, player eligibility, period sorting and
  navigation, authenticated recalculation endpoints, and existing error handling
  unchanged.
- Fixing stale cached individual summaries is explicitly out of scope; removing
  completion does not make those summaries fresh.
- Do not edit historical Prisma migrations or historical implementation logs. Do
  not delete existing audit entries.
- Never run the API test suite against a shared or valuable database: its setup
  deletes data before each test. Use a confirmed isolated disposable database,
  not merely a database assumed to be a test database.
- Do not commit implementation work until the user authorizes execution.

## Review focus

1. Months and years with existing battles remain visible and correctly ordered
   without a completion flag (Task 2 API tests).
2. Both existing and lazily created clan summaries and player reports remain
   readable without completing a period (Task 2 API tests).
3. Removed endpoints return 404, while authenticated recalculation still works
   (Task 2 API tests).
4. Anonymous and administrative users can navigate both period pages without
   completion controls or status badges (Task 3 frontend tests).
5. Migrating previously complete and incomplete periods preserves every
   non-status column and related records (Task 1 migration verification).

## File map

- `database/prisma/schema.prisma`, a new migration under
  `database/prisma/migrations/`, and `database/prisma/seed.ts`: remove persisted
  flags without touching existing migrations.
- `common/src/types/index.ts` and `common/src/schemas/index.ts`: remove
  completion fields from shared contracts.
- `api/src/services/battle.service.ts`: remove flag values from summary
  creation, preserving summary updates.
- `api/src/routes/monthly-stats.ts` and `api/src/routes/yearly-stats.ts`: remove
  completion routes, list lookups and response fields; retain reporting and
  recalculation.
- `api/tests/routes/period-stats.test.ts` (new) and
  `api/tests/services/battle.service.test.ts`: cover the changed API contracts
  and summary behavior.
- `frontend/src/pages/stats/MonthlyStatsPage.tsx` and
  `frontend/src/pages/stats/YearlyStatsPage.tsx`: remove controls and status
  displays.
- `frontend/tests/pages/PeriodStatsPages.test.tsx` (new): exercise both pages
  with the revised API contracts.
- `specs/high-level-spec.md`, `specs/epics-and-stories.md`, and
  `database/README.md`: remove current requirements and schema documentation for
  period completion.

## Task 0: Establish regression tests

- [x] Before changing the schema or implementation, add the API and frontend
      tests specified in Tasks 2 and 3. Run
      `npm run test --workspace=api -- tests/routes/period-stats.test.ts`
      against a confirmed disposable test database and
      `npm run test --workspace=frontend -- tests/pages/PeriodStatsPages.test.tsx`.
      Verify that the new assertions fail because completion fields, routes, or
      controls still exist, not because of fixture or setup errors. The API test
      setup deletes all data in its configured database.

## Task 1: Schema and migration

**Interfaces:** The monthly and yearly Prisma models retain all existing fields
except `monthComplete` and `yearComplete`. The corresponding SQL columns are
dropped; no other schema or data changes are intended.

- [x] Before adding the new migration, apply the current migration history to a
      **new disposable, isolated PostgreSQL database**. Insert representative
      monthly and yearly summary rows with both `true` and `false` flags and
      related battle/player and audit data. Record each summary row excluding
      its status column, plus related row counts and identifiers.
- [x] Remove the two fields and their now-empty status headings from
      `database/prisma/schema.prisma`. Create a new timestamped migration after
      `20261130124500_add_left_action_code` containing only:

  ```sql
  ALTER TABLE "monthly_clan_performance" DROP COLUMN "month_complete";
  ALTER TABLE "yearly_clan_performance" DROP COLUMN "year_complete";
  ```

- [x] Remove `monthComplete` from the monthly seed data and remove the two
      fields from the shared TypeScript types and Zod schemas. Regenerate Prisma
      with `npm run db:generate` and rebuild common with `npm run build:common`;
      do not hand-edit ignored generated files.
- [x] Apply the new migration to that database. Verify both columns are absent
      via `information_schema.columns` and that the recorded non-status rows,
      related data, and audit records are unchanged. Separately apply the full
      migration history to a second empty disposable database and verify the
      resulting schema. Do not reset or drop any pre-existing database.

## Task 2: Remove backend completion behavior

**Interfaces:** `GET /api/clans/:clanId/stats/months` returns
`{ monthId: string, battleCount: number }[]`; the years equivalent returns
`{ yearId: string, battleCount: number }[]`. Individual clan summaries retain
their existing fields except `monthComplete` or `yearComplete`. The two
`POST .../complete` routes no longer exist; both `POST .../recalculate` routes
remain.

- [x] Add focused Fastify integration tests in
      `api/tests/routes/period-stats.test.ts`, using the existing app and
      isolated-test-database helpers. Seed battles in two months spanning two
      years and a player with at least three battles in one period. Assert:
  - Anonymous month/year lists are newest-first, include correct battle counts,
    and have exactly the two documented fields.
  - Monthly and yearly clan summaries return their expected counts and no
    completion field, both when an existing summary is present and when the
    summary is generated on demand.
  - Monthly and yearly player reports remain accessible with the established
    three-battle eligibility rule, without a completion action.
  - Authenticated calls to both removed completion URLs return 404;
    authenticated monthly and yearly recalculation still return 200 and recreate
    summaries.
- [x] Remove completion schemas and endpoints, completion-only lookups and list
      `isComplete` fields, summary response fields, and creation values in both
      route files. Remove `getMonthIdsForYear` only if no longer used. Retain
      `authenticate` and audit imports needed by recalculation.
- [x] Remove only the two completion values from summary creation in
      `api/src/services/battle.service.ts`. Extend
      `api/tests/services/battle.service.test.ts` to assert that creating,
      updating, and deleting battles still updates monthly and yearly clan
      summaries, including deletion of the last battle in a period.
- [x] Rerun the new API test and
      `npm run test --workspace=api -- tests/services/battle.service.test.ts`;
      both must pass against the isolated migrated database. Resolve any
      regressions caused by the change.

## Task 3: Remove frontend completion UI

**Interfaces:** Both pages consume the Task 2 list and summary shapes. They
continue to fetch clan and player statistics and navigate by month/year; no
completion mutation is made.

- [x] Add `frontend/tests/pages/PeriodStatsPages.test.tsx` using React Testing
      Library, a `QueryClientProvider`, router, and mocked API responses. For
      each page and both anonymous and clan-admin contexts, assert the period
      selector and summary/player statistics render, and no Mark Complete/Reopen
      button, completion badge, checkmark, or completion explanation appears.
      Change the selector and assert navigation to the selected period.
- [x] In both pages remove the completion-specific interfaces, mutation,
      confirmation handlers, status indicators, authorization checks and unused
      imports. Retain the selector, formatting, sorting, loading/error states,
      summary cards, player table, and navigation links.
- [x] Rerun the frontend test command and verify it passes.

## Task 4: Documentation, verification, and rollout

- [x] Remove the two completion fields from the entity tables in
      `specs/high-level-spec.md` and `database/README.md`. In
      `specs/epics-and-stories.md`, remove completion/in-progress list criteria
      and mark Story 6.9 removed without renumbering subsequent stories.
      Preserve historical implementation logs and migration history.
- [x] Search tracked current source and documentation for `monthComplete`,
      `yearComplete`, `month_complete`, `year_complete`, completion endpoint
      paths, and period-completion UI text. Confirm remaining matches are
      limited to historical migrations/logs, the new migration, this plan, or
      tests asserting removal.
- [x] Run `npm run db:generate`, `npm run build:common`, `npm run type-check`,
      and `npm run build`. Run the targeted tests above and relevant existing
      battle/period tests against the isolated database. Record exact failures
      and address any caused by this change; do not claim unrelated pre-existing
      failures are fixed.

  Validation: `npm test` passed (41 frontend tests, 140 API tests, 288 common
  tests; 4 skipped); type-check and full build passed. Restoring the local
  pre-migration backup into a disposable database and applying the migration
  preserved the canonical data snapshot
  (`efcf5a0fa472b801e1e26e1368e25e6b9a6748287d8cf9fde4f0a08d8f30b0ac`) and
  removed both completion columns. A fresh database also applied all migrations
  and passed the schema assertion.

### Local development and test-server rollout

- [x] Back up the local development database and verify the backup by restoring
      it into a new disposable database.
- [x] Record the local development schema and a hash of all non-status summary,
      battle, player-stat, and audit rows before migration.
- Pre-migration canonical data snapshot SHA-256:
  `efcf5a0fa472b801e1e26e1368e25e6b9a6748287d8cf9fde4f0a08d8f30b0ac`.
- [x] Apply the migration to the local development database. Verify both
      completion columns are absent and the recorded data hash is unchanged.
- [x] Push the deploy-ready commit and deploy the test server using the
      migration-safe workflow: verify backups, update frontend, replace the API,
      apply the migration, then verify period reads and schema.

  Test deployment commit `7c511bcd1a604857c674591572aecf74ea57bbe2` succeeded in
  [workflow run 51369681862](https://github.com/webzeppelin/angry-birdman/actions/runs/51369681862).
  Both database backups were checksum-verified and restored to disposable
  databases; frontend and API were replaced before migration; the schema
  assertion, monthly/yearly reads, service health checks, and HTTP health check
  all passed. Initial run 51368426278 stopped during backup verification before
  replacing services or migrating because container-side `psql` lacked
  `PGPASSWORD`; the workflow was corrected and the successful run repeated the
  full sequence.

- [ ] Before production rollout, take the normal database backup and verify it
      is usable. Deploy the new frontend first, then replace **all** old API
      instances with the new API while the old columns still exist, verify
      period reads, and only then apply the migration and verify monthly/yearly
      reads and recalculation again. Old Prisma clients may select the dropped
      columns and fail after migration. The existing `scripts/deploy-prod.sh`
      runs migrations before replacing containers, so **do not use that sequence
      unchanged** for this release; coordinate the rollout explicitly.
      Production deployment is outside the current request and remains pending.
- [ ] If rollback to the old API is necessary after the migration, first restore
      both Boolean columns as `NOT NULL DEFAULT false` with a reviewed forward
      repair migration, then deploy the old API. Original flag values are
      intentionally discarded; do not restore an entire database over newer data
      solely for these flags.
