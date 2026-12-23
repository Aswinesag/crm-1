# Phase 5 — Engineer Directory and Reminder Recipient Policy

## Outcome

The two owner-approved policies are implemented: Coordinator and Engineer directory responses are limited to `_id`, `name`, and scoped `taskCount`; internal reminder recipients must have explicitly stored Boolean `userDeleted: false` and `isWork: true`. Admin and Super Admin retain their existing authorized contact/presence fields. No workbook grant, user role assignment or external-email policy was changed.

## Inspected and changed files

Inspected `backend/controllers/leadController.js`, `backend/controllers/reminderController.js`, Lead/Reminder/User models, the Lead and reminder routes, authentication and authorization middleware, resource-scope service, Lead identity/resource-scope/session/user-administration tests, backend test scripts, frontend directory fetching and Redux consumers, and `ReminderPopup.jsx`.

Changed:

- `backend/controllers/leadController.js` and `backend/controllers/reminderController.js`.
- `backend/test/directoryReminderPolicy.test.js` and `backend/test/leadIdentity.integration.test.js`.
- `frontend/src/pages/CreateLead.jsx`, `Leads.jsx`, `LeadView.jsx`, `EnquiryView.jsx` and `OpportunityView.jsx`.
- This report. No schema, route, registry or permission workbook was changed.

## Engineer directory

The existing authenticated `GET /api/leads/engineers-with-task-count` route still requires `leads:view`; no action or role grant was added. Selection is limited to working, non-deleted Engineer records, with BSON type checks excluding malformed flags. Counts are computed from the existing caller-scoped Lead aggregation. The authenticated `req.user`, never a body/query identity, decides the disclosure shape; missing/malformed identities, inactive/deleted actors and unsupported roles fail closed. The approved Manager scope metadata does not enable Manager directory access.

| Requester | Before | After |
| --- | --- | --- |
| Coordinator or Engineer | `_id`, `name`, `email`, `phoneNum`, `active`, `taskCount` | `_id`, `name`, `taskCount` only |
| Admin or Super Admin | `_id`, `name`, `email`, `phoneNum`, `active`, `taskCount` | Same authorized response fields |

Assignment and reminder selectors use IDs and names; five Lead-related screens displayed `assignedTaskCount`, although this API returns `taskCount`. Those five consumers now read `taskCount`; the response remains `{ success, data }` and the task-count property was not renamed. The selectors do not require the removed contact/presence fields. Inactive and deleted Engineers remain excluded from new assignments; assignment transaction logic and action checks were not modified.

## Reminder recipients

`engineerIds` remains the existing input name, but eligible internal recipients are not restricted to Engineer roles. The controller ignores invalid ObjectIds, normalizes and deduplicates valid IDs, then queries users with both explicit eligibility flags. MongoDB `$expr` checks the BSON types in addition to equality because ordinary equality can match array elements; missing, string-valued, array-valued and other malformed flags fail closed. The API does not add recipient email addresses to its response. Existing Lead-linked permission and resource-scope checks run as before, and no historical Reminder is edited.

`customerEmails` behavior is deliberately unchanged: values supplied by the request are combined with eligible internal addresses and the authorized linked Lead email, deduplicated and sent by the existing email utility. Server-side ownership, domain restrictions, format validation and the frontend's recipient-count limits are not enforced here. An external address, or the linked Lead address, could coincide with an inactive/deleted user's email; filtering the **internal ID** channel does not prohibit that external channel. Whether and how to restrict external recipients remains an owner decision. Eligibility is checked when internal users are queried; this change does not serialize deactivation with the subsequent external email delivery.

## Validation

The backend package's full `npm test` script includes migration-related integration files, so it was not invoked. The explicitly selected non-database command was:

```text
node --test test/directoryReminderPolicy.test.js test/resourceScopeService.test.js test/authorizationService.test.js test/coreBusinessAuthorization.test.js test/authSession.test.js test/userAdministration.test.js
```

**57 passed, 0 failed, 0 skipped.** The new mocked tests cover the four current roles' field projections, forged role parameters, invalid/unsupported actors, scoped count predicates, deduplicated internal IDs, eligible non-Engineer users, invalid IDs and external-email preservation. Existing selected tests cover Lead authorization, scope, session invalidation and administration safeguards. Model and email operations in the new focused tests are mocked.

The guarded `leadIdentity.integration.test.js` ran on a newly created disposable MongoDB 9.0.8 single-node replica set bound to loopback on port 37197, using only the dedicated `codex-lead-identity-test` database. Its hook checked the process ID, replica-set name, loopback port and data directory before fixture writes and dropped that dedicated database afterward. **15 passed, 0 failed, 0 skipped.** It exercised actual MongoDB directory projections and scoped counts, inactive/deleted/missing/malformed/array eligibility fields, duplicate IDs, eligible non-Engineer recipients, unchanged historical reminder data, linked-Lead checks and unchanged external recipients. The email transport was mocked; no real messages were sent. After verification that only MongoDB's internal databases remained, the disposable server was stopped and its new data directory removed. No production or development database was accessed.

Frontend permission/rendering tests: **18 passed, 0 failed**; these are not browser journeys. The production build using the already installed Vite binary passed; it reported the existing large-chunk warning. Its verified newly created temporary output was removed afterward.

Backend syntax checks passed. Targeted backend ESLint checks for `no-unreachable`, `no-dupe-keys`, and `no-constant-condition` passed. The normal frontend lint run on the five touched pages reported **11 existing errors** in untouched lines: `no-unused-vars` and `no-constant-binary-expression`. Rerunning those pages with those two existing rule categories disabled passed; this is not a clean full lint result. `git diff --check` reported no whitespace errors, only line-ending notices.

No migration, seed, backfill, payment-index migration or procurement identity migration test/script was run. The package's other database-backed suites were not run in this phase.

## Integrity and remaining decisions

The workbook SHA-256 remains `7922d804220ade8f22f0cd08fffe3d99961f48b887448650caeecf682afe62f3`; registry version remains `rbac-workbook-v1`. The workbook, registry and its grants, existing role assignments, real user records and historical reminders were not modified. No dependency was installed and no commit or push was made. Disposable test fixtures were not real user accounts.

Remaining owner decisions concern external recipient ownership/validation/limits and whether recipient eligibility must be rechecked or coordinated against concurrent account deactivation during delivery. Prior Phase 5 deployment and performance limitations, including the transaction-capable MongoDB requirement for assigned-Lead operations, remain as documented in `RBAC_PHASE_5_RESOURCE_SCOPE_HARDENING_REPORT.md`.
