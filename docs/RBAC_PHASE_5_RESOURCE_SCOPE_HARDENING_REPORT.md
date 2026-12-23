# Phase 5 — Resource-Scope Query and Assignment Hardening

## Outcome and boundaries

The two related-resource listings now evaluate Lead visibility in MongoDB without building a collection-wide Lead-ID array in Node.js. Lead creation with an Engineer and Lead reassignment use a transaction that writes the eligible Engineer User as well as the Lead; the shared User write coordinates assignment with account deactivation, deletion and role changes. The existing shared resource-scope predicates and workbook action gates remain authoritative. No additional roles, role inheritance or new API endpoints were introduced.

Real replica-set tests passed in the dedicated disposable environment described below. This is not a deployment or production-data validation; the full package suite was intentionally excluded because it includes migration-related tests. See operational limitations and owner decisions below.

## Files inspected and changed

Inspected the Phase 5 foundation report; resource and Lead scope services; Lead, reminder, activity-log and user controllers/models; user administration and transaction guard services; Lead, reminder, log and user routes; RBAC and identity tests; backend scripts and integration cleanup hooks; and frontend reminder, Engineer directory and log consumers. Existing unrelated worktree changes were preserved.

Changes in this phase:

- `backend/controllers/reminderController.js`, `backend/controllers/logController.js`, `backend/controllers/leadController.js`.
- `backend/models/Lead.js`, `backend/models/User.js` for internal conflict guards.
- `backend/test/leadIdentity.integration.test.js`, `backend/test/resourceScopeService.test.js`, `backend/test/coreBusinessAuthorization.test.js`.
- This report. No frontend source or API route was changed.

## Reminder visibility

Reminder ownership is selected using `resourceScopeService`. If a scoped reminder has a non-null Lead reference, the controller checks the existing `leads:view` decision; a registry failure returns 503. MongoDB `$lookup` uses the actual `Lead.collection.name`, the same `scopeFor(user, true)` predicate as other Lead access and an exact ObjectId comparison. A database `$match` keeps unlinked reminders and linked reminders whose Lead is visible, followed by the existing ascending date sort. Missing, inaccessible or malformed references are not returned. When there are no linked reminders, existing non-Lead behavior does not depend on Lead registry availability. There is no JavaScript list of all related Lead IDs.

The separate reminder-creation path still checks `leads:view` and scoped Lead access before retrieving a Lead email. Calendar and non-Lead reminder permissions were not invented or changed.

## Activity-log visibility and marking read

The non-admin aggregation uses scoped MongoDB lookups for the single `leadId` and bulk `leadIds`. It retains an own unlinked log, an accessible single-Lead log, and an own bulk log only when every referenced Lead is visible. An inaccessible, missing or malformed single or bulk reference fails closed. Admin and Super Admin retain their existing company-wide log policy. A registry failure for non-admin Lead visibility returns 503. The existing latest-100 response and response fields are retained.

For a non-admin mark-read operation, candidate IDs are streamed in batches rather than collected for the entire database. Each candidate is rechecked inside a transaction, and any referenced visible Leads receive a hidden `scopeGuardVersion` increment before the log update. This makes a concurrent write that changes Lead ownership conflict with the mark-read transaction; retry re-evaluates visibility. Only then is the actor added to `readBy`. Admin/Super Admin retain the existing company-wide `updateMany`. Transactions are per log, so an error partway through can leave earlier authorized logs marked and returns an error for the operation; retrying is idempotent. This path incurs additional database writes and transaction cost.

The currently approved workbook denies `audit_log:edit` to Coordinator and Engineer. The non-admin mark-read scope and concurrency tests call the controller directly to validate the foundation and do **not** claim that their route grants this action; the real route denial was separately checked.

## Engineer assignment concurrency

The transaction performs `findOneAndUpdate` on the actual User with `_id`, `role: Engineer`, `userDeleted: false`, and `isWork: true`, incrementing the hidden `assignmentGuardVersion` without changing `sessionVersion` or User timestamps. It then creates or updates the scoped Lead and writes the corresponding activity log in the same transaction. `withTransaction` handles transient write conflicts; a failed Lead or audit write rolls back the User guard and Lead change. The existing administrator deactivation/deletion/role-change operations write that same User document, so they conflict with the assignment write even though a transaction that merely read User and wrote Lead would not. The existing authenticated `leads:create`/`leads:assign` checks and Lead ObjectId scope remain in place.

If assignment commits first, later deactivation leaves its historical Lead assignment intact. If deactivation commits first, a retry no longer finds an eligible Engineer and the assignment is rejected. Concurrent assignments also write the Lead, so the committed ID and display name come from the same transaction. No Lead is automatically reassigned. No session is invalidated merely by assignment.

## Database isolation and actual results

An installed local MongoDB 9.0.8 binary was started as a **new** single-node replica set, `codexRbacValidation`, bound only to `127.0.0.1:37197`, with a newly created `D:\crm\.tmp-rbac-repl-37197` data directory. Before test writes, the tests verified the exact loopback port, replica-set name, process ID and storage path. Test fixtures were created only in `codex-lead-identity-test` and `codex-rbac-maker-checker-test`; the existing guarded cleanup hooks dropped those test databases. After the tests, the verified disposable instance contained only `admin`, `config` and `local`. No production or development database was connected to.

The disposable server was shut down and its verified newly created data directory removed. The separate Vite build output at `.tmp-rbac-hardening-build` was left in place because its pre-build existence was not verified; it was not emptied by Vite.

| Validation | Actual outcome |
| --- | --- |
| `node --test test/leadIdentity.integration.test.js` with the guarded disposable replica URI and PID | **14 passed, 0 failed**. Includes Coordinator/Engineer ObjectIds, Admin/Super Admin, inaccessible/deleted/malformed Lead references, own/single/bulk logs, scoped marking, concurrent ownership change, both assignment/deactivation orderings, concurrent assignments, audit-failure rollback, historical assignments, unchanged session versions, and unavailable/inconsistent registry. |
| `node --test test/makerChecker.replica.integration.test.js` with its separate guarded disposable database | **9 passed, 0 failed**. Includes maker-checker, rollback, concurrent workflows and real Super Admin guard/Option A checks. No migration test was run. |
| Explicit non-database backend selection: resourceScopeService, authorizationService, coreBusinessAuthorization, remainingModulesAuthorization, makerChecker, permissionEndpoints, authSession, userAdministration, financeAuthorization, errorSecurity, rbacDirectHttp, invoiceCalculations, razorpayWebhook and subscriptionService | **83 passed, 0 failed**. Mocks and local HTTP are not database-backed tests. |
| Frontend permission model and rendering tests | **18 passed, 0 failed**; not browser journeys. |
| Frontend production build via the installed Vite binary, separate temporary output directory | **Passed**; Vite warned about large chunks. The `npm run build` wrapper initially failed due to sandbox access to the user's npm configuration, so the installed Vite entry point was invoked directly without installing anything. |
| `node --check` on changed controllers/integration test; targeted ESLint `no-unreachable`, `no-dupe-keys`, `no-constant-condition`; `git diff --check` for tracked changed source | **Passed**. The first ESLint invocation from the frontend directory ignored backend files; rerunning from the repository root checked them. Git reported line-ending notices. |

The full `npm test` script was **not** invoked: it includes `procurementMigration.integration.test.js` and other integration suites. Migration, payment-index migration, procurement identity migration, backfill and seed scripts/tests were deliberately excluded. Other database suites, including payment reconciliation, socket, product, inventory, GRN, purchase bill and accounts payable integration suites, were not run as part of this task. Tests use disposable fixture User and Role records, not real accounts; no seed script was executed.

## Engineer-directory disclosure review

`GET /api/leads/engineers-with-task-count` is guarded by `leads:view`. The workbook grants that action to all four current roles: Super Admin, Admin, Coordinator and Engineer. It grants `leads:assign` to the first three but **not** Engineer. The endpoint currently returns `_id`, `name`, `email`, `phoneNum`, `active` and `taskCount` for eligible Engineers, with counts derived from the caller's Lead scope. The frontend assignment dropdowns and reminder selector use `_id` and `name`; several display `assignedTaskCount`, while the API actually returns `taskCount`. Contact and presence fields were not found necessary in those reviewed selector consumers.

The workbook grants a module action, not an explicit staff-directory/contact disclosure policy; it does not answer whether all `leads:view` users should see those fields. Requiring `leads:assign` would remove the endpoint from Engineers and affect the global Layout and reminder selector, so it was not imposed without approval. Owner decision needed: permitted roles, minimal fields, and whether selection for reminders should be separated from assignment. The count-name mismatch is a presentation issue, not silently changed here.

## Reminder-recipient policy review

`engineerIds` are filtered as syntactically valid IDs and queried with `userDeleted: { $ne: true }`; the backend does not require `role: Engineer` or `isWork: true`. Deleted records are excluded, but inactive users and non-Engineer users can receive mail if their IDs are submitted. `customerEmails` are accepted from the request and combined with selected-user emails and any authorized linked Lead email; backend code does not enforce recipient ownership, email-domain restrictions, or the UI's count/format limits. Recipients are deduplicated. This may allow unintended notifications or disclosure of reminder content. The frontend displays Engineer choices but is not an authorization boundary. Owner decisions are needed on recipient eligibility, permitted external recipients, validation, limits and disclosure policy; no new recipient policy was silently implemented.

## Deployment and remaining limitations

- Assigned-Lead writes and non-admin mark-read now require a transaction-capable replica set. Deployments using a standalone MongoDB must be upgraded/configured before using those paths; failures fail closed rather than falling back to an unsafe read-then-write sequence. Existing unassigned Lead creation is unchanged.
- Related-resource joins and per-log transactions can be expensive at scale. Index/query-plan review, load testing and an approved pagination/API strategy remain advisable; this implementation removes the collection-wide Node.js ID array, not all server-side scanning or the existing unpaginated reminder response.
- `assignmentGuardVersion` and `scopeGuardVersion` are internal fields and are not a replacement for session invalidation, action permissions, auditing or maker-checker. Existing documents need no backfill: `$inc` initializes a missing field.
- Directory and reminder-recipient decisions above remain unresolved. No Manager reminder policy, additional canonical role, role inheritance, Delivery, Simulation or Manufacturing backend workflow was introduced.

## Integrity

The workbook SHA-256 remains `7922d804220ade8f22f0cd08fffe3d99961f48b887448650caeecf682afe62f3`, matching the prior design report; registry version remains `rbac-workbook-v1`. No workbook, registry grants or existing role assignments were changed. No real user records, production/development data, migrations, backfills, seed scripts, dependency installations, commits or pushes were changed or executed in this phase. The historical earlier-phase test-invocation uncertainty recorded in the foundation report remains separate and is not retroactively resolved by this phase.
