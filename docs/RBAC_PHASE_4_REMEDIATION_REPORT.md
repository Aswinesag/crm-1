# RBAC Phase 4 — Consolidated frontend remediation report

## Outcome

The requested source-review defects were addressed within the existing Phase 4 architecture. UI checks are not a security boundary: protected server operations continue to use backend authorization. Returns, delivery tracking/simulation and manufacturing were not converted into backend workflows.

### Changes made

1. **Routes and signed-out handling:** Route checks normalize case and trailing slashes consistently, require a known mapped route before evaluating extra actions, and preserve the additional create/edit requirements for route variants. Profile and calendar use the same normalization without a new workbook mapping. Signed-out `RouteBoundary` redirects to `/login` instead of reporting indefinite loading. The create-user handler checks the relevant grants before proceeding.
2. **Returns:** The local prototype requires `dispatch:create` and `dispatch:delete` for its respective controls and handlers, and hides an open create form if its grant is lost. Status transitions have no established approved action mapping and are disabled for everyone; the current status remains visible. No backend persistence or server-side protection was added or claimed.
3. **Matrix:** Parsing now checks array types and cardinalities, nonempty unique keys and display names, optional hierarchy metadata when supplied, references, all 420 unique role/module pairs and eight boolean decisions per pair. The existing HTTP response intentionally omits hierarchy metadata and remains supported. Missing display cells fail visibly as unavailable. The read-only page distinguishes 403 from unavailability, offers retry after transient errors, and ignores stale or post-unmount responses.
4. **User administration:** The edit form omits unchanged active-state fields. The controller returns the actual security-change result from the successful mutation/transaction and revokes sockets only after a real committed role or active-state change. Session-version changes, Option A, self-role-change checks, transactional last-active-Super-Admin protection and field allowlists remain intact.
5. **Preloads:** Leads, engineer counts, reminders and users load independently under their existing permission conditions, with independent error handling and the existing unmount guard. No access condition was broadened.
6. **Create-user avatar:** The current create-user backend does not accept or persist avatar URLs. The misleading photo upload and unused external upload were removed from account creation rather than expanding the backend contract. Existing self-profile avatar handling was not changed.
7. **Tests:** Added route-variant, malformed matrix, stale retry, preload-isolation, local Returns visibility, unsupported-avatar, defensive table and user security-change regressions. Expanded permission endpoint coverage for authentication, forged inputs and claims, registry/role failures, session changes and all expected role/module/action pairs.

## Files changed for this task

- `frontend/src/permissions/routePermissions.js`, `RouteBoundary.jsx`, `permissionModel.js`, `MatrixTable.jsx`, `matrixLoader.js` (new), `preload.js` (new).
- `frontend/src/pages/PermissionManagement.jsx`, `CreateUser.jsx`, `ReturnsAndReplacements/Returns.jsx`.
- `frontend/src/components/Layout.jsx`, `UserTable.jsx`.
- `backend/controllers/userController.js`.
- `frontend/test/permissionModel.test.js`, `permissionRendering.test.js`.
- `backend/test/permissionEndpoints.test.js`, `userAdministration.test.js`.
- `docs/RBAC_PHASE_4_REMEDIATION_REPORT.md` (this report).

The production build also generated ignored output under `frontend/dist`. The workspace already contained substantial unrelated uncommitted changes; those were preserved.

## Validation actually performed

| Check | Result |
| --- | --- |
| Frontend permission and rendering tests (`node --test test/permissionModel.test.js test/permissionRendering.test.js`) | 17 passed, 0 failed, 0 skipped. Rendering tests use server-side React rendering; they are not interactive browser tests. |
| Focused backend permission endpoint, user administration and session tests | 26 passed, 0 failed, 0 skipped, including the final endpoint fixtures. |
| Additional focused authorization/socket/session set | 34 passed, 0 failed, 1 skipped (real Socket.IO database integration). |
| Full backend suite | 98 tests: 87 passed, 0 failed, 11 skipped. Dedicated test URI environment variables were set empty for this invocation to prevent tests with destructive cleanup from connecting to any existing database. |
| Frontend production build | Passed using the installed Vite CLI; Vite reported the existing large-chunk warning. |
| Targeted ESLint for all changed frontend source and test files | Passed: 0 errors, 0 warnings. |
| Full frontend ESLint, quiet mode | Failed with 70 errors in the existing wider baseline; changed frontend files passed the targeted check. A before/after full-baseline count was not measured. |

`npm test` itself could not start in the sandbox because the installed npm entry point hit an `EPERM` accessing `C:\Users\Aswin`. The equivalent project test commands were therefore run directly with Node; the backend command was read from its existing package script. No dependencies were installed.

The 11 skipped database-dependent tests cover AP/supplier payment transactions; GRN; inventory; maker-checker/replica-set concurrency and rollback; payment reconciliation; procurement; procurement migration; product master; product settings; purchase bills; and real Socket.IO wiring. No disposable MongoDB environment was supplied for this task. Controller-level mocked session/revocation tests passed, but real socket revocation and replica-set concurrency were **not** revalidated here.

The approved workbook grants `role_permission_settings:view` to all 14 roles, including the four currently assignable user roles. The valid-user denied-matrix guard test therefore uses an injected denied decision on an isolated test route; it does not claim that an existing approved workbook role is denied the live matrix endpoint. Endpoint tests also verify registry and role failures using mocks rather than a real database. Matrix retry/recovery and request race handling were exercised through the loader's tests, not through a real browser.

## Preserved decisions and outstanding prerequisites

- Workbook SHA-256 before and after: `7922d804220ade8f22f0cd08fffe3d99961f48b887448650caeecf682afe62f3`. The workbook, `rbac-workbook-v1` implementation and subscription-to-`customer_payments` mapping were not changed. The workbook-to-registry comparison in the backend suite passes for the 3,360 decisions. No role assignment code or real user assignments were changed by this task; the live database was not queried to independently inventory assignments.
- The Returns status transition mapping remains unresolved and its controls are unavailable pending an owner-approved workflow/action mapping.
- The existing calendar filter still displays reminders for Admin, Super Admin and Engineer but filters them for Coordinator. It was deliberately not changed; reminder ownership and visibility policy must be approved before introducing any mapping or expanding access.
- Background permission refresh continues to retain the last validated frontend snapshot while the refresh is pending, as previously documented. Backend session and authorization checks remain authoritative; a timeout/staleness policy is not introduced by this brief.
- Delivery tracking and simulation continue to use the browser-local `DummyTrackingProvider`; Manufacturing remains frontend-local. No backend Delivery or Manufacturing workflow was introduced.
- No production or development database was accessed or modified; no account, role assignment, dependency, commit or push was changed. The checks above do not establish real-browser or database-backed end-to-end completeness.
