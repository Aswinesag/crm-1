# Phase 5 — Resource-Scope Foundation Report

## Status

**OPEN — implementation and mock-based regression checks are in place, but the requested database-backed behavioral assurance is not established, and inherited unbounded/in-memory related-resource filtering remains.** Do not interpret this report as migration readiness or authorization to enable additional roles.

## Architecture and API

`backend/services/resourceScopeService.js` contains scope policy resolution and query construction. It does not authenticate, consult the workbook, grant an action, or enforce maker-checker. Callers must use the server-authenticated `req.user`, perform the exact applicable workbook action checks first, and supply only server-built filters and pipeline stages. No route or client may treat a predicate supplied by a client as authority.

- `resolveScopePolicy(actor, resource)` resolves supported policies and rejects malformed identities, deactivated/deleted users, unknown roles and unresolved resource combinations.
- `scopeForResource(actor, resource, options)` builds the corresponding MongoDB predicate; unresolved inputs produce an impossible `_id` predicate.
- `intersect` and `scopedQuery` combine trusted server-built filters with scope using `$and`; filters cannot replace scope.
- `scopedIdQuery` uses the same resource policy for object lookup and an impossible predicate for malformed IDs. `findRelated` performs a scoped model lookup and leaves missing/inaccessible references indistinguishable.
- `scopeAggregation` prepends a scoped `$match` before server-built aggregation stages.
- `leadAccessService` remains the compatible `scopeFor` / `byIdWithinScope` adapter for existing Lead callers.

Scope must not be confused with action permission, record assignment, related-resource checks, workflow state or maker-checker. This work does not add permission inheritance or new API endpoints.

## Policy and integration

| Role/resource | Policy and status |
| --- | --- |
| Super Admin, Admin / Leads | Existing company-wide scope after the applicable workbook action. |
| Coordinator / Leads | Existing `coordinator_id` equals authenticated User ObjectId; no name fallback. |
| Engineer / Leads | Existing `engineer_id` equals authenticated User ObjectId; no display-name fallback. |
| `manager` / Leads | Owner-approved company-wide scope represented explicitly in the service, conditional on an action grant. It is not an enabled User role: the current User enum and authorization alias resolution are unchanged. |
| Admin, Super Admin / tickets | Existing company-wide ticket list/update; ticket count remains current-user-only. |
| Coordinator, Engineer / tickets | Existing creator (`user`) scope; no inferred assignee or team visibility. |
| Manager / tickets, reminders, activity logs | Unresolved; shared policy fails closed rather than settling disclosure or count rules. |
| Legacy roles / activity logs and reminders | Existing administrator versus own/visible-Lead behavior retained; Lead-related access uses the shared Lead scope. Non-Lead reminders retain existing behavior, not a newly invented workbook permission. |
| Other ten currently unavailable roles | Unsupported; no new role assignments, hierarchy inheritance or inferred resource policy. |
| Procurement, inventory, finance, directory, Calendar and sensitive fields | No new record-scope policy. Existing authorization and workflow behavior remains in place; separate resource-disclosure policies remain unresolved where applicable. |

Lead list, deleted list, company lookup, object operations, notes, assignment and quotation paths continue through the adapter. Deleted-list and company filters now intersect explicitly; task-count aggregation applies scope first. Reports and both export formats continue to require their existing report and Lead action permissions and use the same scoped Lead query; selected-user/search filters narrow it. Ticket list/update uses the shared policy; creator-only count remains unchanged. The activity-log controller applies the shared role policy and existing Lead-related visibility, and now returns 503 when Lead registry authorization is unavailable. Lead-linked reminder creation checks `leads:view` and performs a scoped related lookup before obtaining the email or creating a reminder. Non-Lead reminder behavior and subscription reminder mapping are not redesigned. Route action gates, user administration, payment, maker-checker, delivery and manufacturing workflows are not modified.

## Identity and assignment

Lead ownership is never established from `createdBy`, `assignedTo`, names, email, client-supplied role or display data. Historical Leads lacking trustworthy ObjectId references remain inaccessible to non-administrators. No historical records were backfilled. New assignments on create and reassignment require an existing Engineer with `userDeleted: false` and `isWork: true`; the engineer-selection list uses the same eligibility. Historical assignments are not automatically modified when an Engineer becomes inactive. The existing `leads:assign` route gate remains.

## Validation performed in this continuation

The backend package script includes migration and database integration files, so it was not used here. After inspecting the selected files for connection, migration, seeding and test hooks, the following explicit non-database command was run:

```text
node --test test/resourceScopeService.test.js test/authorizationService.test.js test/coreBusinessAuthorization.test.js test/remainingModulesAuthorization.test.js test/makerChecker.test.js test/permissionEndpoints.test.js test/authSession.test.js test/userAdministration.test.js test/financeAuthorization.test.js test/errorSecurity.test.js
```

Result: **71 passed, 0 failed, 0 skipped**. Tests use model stubs and, where applicable, local Express requests; these are not database or browser tests. The new tests cover supported/unsupported scopes, malformed actors, ObjectId predicates, intersection, aggregate stage ordering, inaccessible related lookups, eligibility query conditions, allowed and rejected assignment behavior using stubs, ticket visibility and selected reminder/log behavior. Existing selected tests cover route action gates, selected report/export scenarios, authentication, administration, maker-checker and registry failures with mocks. A first focused run had two failures due to assertions/mocks expecting the former top-level predicate shape; they were updated to assert the explicit intersection and the rerun passed.

`node --check` passed for the new service and test. `git diff --check` found no whitespace errors in tracked modified controllers (Git printed line-ending notices). The older Lead identity integration test was updated for the approved inactive-Engineer rule and malformed IDs, but was **not executed** here.

### Not run and coverage limits

- All database-backed integration and replica-set tests, including Lead identity, Socket.IO transaction tests and finance/procurement integration tests: not run because database access was not authorized.
- Migration-related tests and the package's full backend suite: not run in this continuation, because the package script includes migration tests and destructive test cleanup. No migration, seeder, backfill or account-modification command was run in this continuation.
- Actual MongoDB query semantics, historical-record behavior, concurrency and complete end-to-end controller/related-resource cases are not verified by the stubs. Not every requested allowed/denied/forged-filter scenario for every touched controller was independently tested. No production/development database was deliberately connected to in this continuation.

**Earlier test-invocation deviation:** before this continuation, an earlier test command included migration-related test files contrary to the instruction to exclude them. The available continuation context does not establish that command's complete output or environment, so this report cannot independently certify whether its conditional database test was skipped or whether any database was reached. The migration test inspected here can call `dropDatabase()` if `MIGRATION_TEST_MONGODB_URI` is set; that name is not present in the current process environment or current `backend/.env`. This present-state observation is not proof of the earlier process environment. No further migration tests were invoked here.

## Remaining risks and limitations

- Reminder listing still loads matching reminders before filtering Lead-linked entries in memory; activity-log visibility still loads all visible Lead IDs before constructing its log predicate. This preserves existing security behavior but does **not** meet the requested avoidance of unbounded loads. A safe database-side join/pagination redesign needs separate, appropriately authorized isolated-database verification before deployment; it has not been represented as implemented.
- Scope helpers trust their server-side actor and server-constructed filter/pipeline inputs. They are not a substitute for route authentication or exact workbook permission checks.
- The Manager scope is policy metadata/future scope, not an assignable account role or an action grant. Separate reminder, user-directory and sensitive-field rules remain unresolved.
- Engineer eligibility is checked on assignment lookup; the test suite does not establish behavior under a simultaneous account deactivation and assignment.

## Integrity and change boundaries

The workbook SHA-256 is `7922d804220ade8f22f0cd08fffe3d99961f48b887448650caeecf682afe62f3`, matching the previously documented value. `rbac-workbook-v1`, the workbook, registry implementation/grants and role schema/assignments were not changed by this continuation. The 3,360 workbook decisions were not edited. No dependency installation, production configuration edit, account assignment, commit or push was performed in this continuation. Existing unrelated worktree changes were retained. The earlier test-invocation uncertainty above prevents an unqualified claim for the entire preceding task history.
