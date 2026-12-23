# Phase 5 — Canonical Role Compatibility

## Status

**Implementation present; validation remains OPEN.** The explicitly prohibited database access means the newly added mixed-representation replica-set concurrency and real database-backed Socket.IO tests were not run. Mocked/model-stub tests and local Socket.IO transport tests passed; they do not establish MongoDB transaction behavior. Do not roll out role changes or claim full acceptance until the guarded disposable replica-set tests have been separately authorized and pass.

## Compatibility and runtime boundaries

`User.role` remains the sole persisted role field. Its enum accepts the exact legacy labels `Super Admin`, `Admin`, `Coordinator`, `Engineer` and all 14 canonical IDs: `super_admin`, `admin`, `manager`, `sales_manager`, `sales_executive`, `purchase_manager`, `purchase_executive`, `production_manager`, `engineer`, `inventory_store_manager`, `accounts_finance`, `dispatch_logistics`, `ticket_support_product_developer`, `coordinator`. No existing user was normalized or updated.

`resolveRoleKey` accepts only these exact values; the old `resolveLegacyRoleKey` remains available and retains its alias-only contract. It does not case-fold, trim or accept display-name approximations. Workbook roles, hierarchy, version, aliases and decisions are unchanged. Hierarchy is not permission inheritance.

The separate server-side `roleAvailabilityService` permits assignment of the four legacy labels and their four canonical equivalents, whose existing scopes are implemented. The other ten canonical identities—including `manager`—are schema/resolver compatible but **not assignable or enabled for runtime authentication/authorization**. This conservative runtime gate prevents a recognized but unscoped role from reaching existing action-only endpoints. Manager's approved company-wide **Lead** scope remains explicit metadata in the scope service but is not an account-activation or unrelated-resource grant. Calendar, reminder, finance, procurement, inventory, directory and other unapproved role/resource policies remain unresolved; enabling any of those roles requires a separate reviewed implementation.

The authenticated `/api/auth/permissions` response supplies `assignableRoles` from the same server policy only when the workbook grants `role_permission_settings:assign`. Frontend selection consumes that snapshot and fails closed if availability is missing. Frontend role labels and filters are presentation metadata only; they never establish permissions. Existing four legacy options remain, and the implemented canonical equivalents are distinguishable options.

## Authorization, administration and sessions

`authorizationService` resolves supported representations to the same canonical registry identity and continues validating the active persisted registry, workbook checksum, role metadata and exact action decision. There is no privileged-name bypass. Unsupported roles fail closed before business actions.

Login and authenticated session checks now additionally validate the active registry and Role metadata, including on endpoints without an action gate. A missing/inconsistent registry returns 503; an inactive/unsupported role fails closed. This adds registry reads to login and authenticated requests, and registry health is now a deployment/availability prerequisite. Login and `/me` return the stored role string unchanged; JWT role claims are not used. Existing session-version invalidation, self-role restrictions, Option A, exact user-management and assignment checks and protected-field rejection remain. An actual representation change invalidates the session even when both strings resolve to the same canonical role; an unchanged field does not.

The Super Admin safeguard recognizes `Super Admin` and `super_admin` and counts both with one MongoDB `$in` query, with the existing active/non-deleted conditions and singleton transaction guard. A BSON string-type check prevents a malformed array containing a Super Admin value from inflating that count. A change between equivalent Super Admin representations does not count as removal, but it is still a role-field change and invalidates the target session. Deactivation, deletion or reassignment away from Super Admin remains guarded. Mixed-role concurrency coverage was added to the existing strictly guarded disposable replica-set test but **not executed** in this phase.

Existing Lead assignment/directory queries recognize both exact Engineer representations, preserving active/deleted eligibility and the earlier transactional assignment guard. Lead resource scope, reports and counts resolve the four equivalent identities without using names or hierarchy. Reminder-recipient policy and Lead-related visibility are unchanged.

## Socket.IO

Handshake and revalidation load the verified database user, resolve exact supported role identities and check the validated active registry. Forged handshake identity/role is ignored. The existing own-user rooms and legacy-named privileged rooms are retained for both representations. Session version, account activity, role changes, registry failures and local `revokeUser` disconnect sessions. Revalidation now includes registry/Role reads, so availability and load should be assessed before deployment. Cross-process revocation is not implemented or claimed.

## Files changed

- Backend model and services: `backend/models/User.js`, `backend/services/rbacRegistryService.js`, new `backend/services/roleAvailabilityService.js`, `authorizationService.js`, `userAdministrationService.js`, `resourceScopeService.js`, `socketSecurity.js`.
- Backend middleware/controllers: `backend/middleware/auth.js`, `authorizeRoleAssignment.js`; `backend/controllers/authController.js`, `userController.js`, `permissionController.js`, `leadController.js`, `reportController.js`.
- Frontend: `frontend/src/permissions/supportedRoles.js`, `permissionModel.js`; `frontend/src/pages/CreateUser.jsx`, `Users.jsx`, `Report.jsx`, `Dashboard.jsx`; `frontend/src/components/UserTable.jsx`, `DeletedUserTable.jsx`, `CalendarComponent.jsx`.
- Tests: new `backend/test/canonicalRoleCompatibility.test.js` and `canonicalSocket.test.js`; updated `authSession.test.js`, `userAdministration.test.js`, `resourceScopeService.test.js`, `directoryReminderPolicy.test.js`, `permissionEndpoints.test.js`, `coreBusinessAuthorization.test.js`, `remainingModulesAuthorization.test.js`, `makerChecker.replica.integration.test.js`, `socketSecurity.integration.test.js`, `frontend/test/permissionModel.test.js` and `permissionRendering.test.js`.
- This report. No source routes, migrations, seeders, database records or dependencies were changed.

## Remaining direct role uses

- `leadController` and `reportController` use explicit `$in` values for the two equivalent stored Engineer/Coordinator strings, with scalar-string type checks to exclude malformed array roles; these are database filters, not inferred hierarchy or permission grants.
- The Super Admin count uses an explicit `$in` over the two approved stored representations; each user is counted once. Socket privileged room names intentionally remain `role:Admin` and `role:Super Admin` for compatibility, after canonical resolution.
- `frontend/src/permissions/supportedRoles.js` contains four legacy-to-canonical mappings for presentation/filter equivalence only; assignment availability comes from the server. Calendar retains its existing role-based presentation behavior for equivalent representations; no new reminder policy was inferred.
- `backend/utils/migrations/accountsPayableBackfill.js` retains legacy-only operational actor checks. Seed and migration scripts retain their existing legacy fixtures. They were neither changed nor executed; canonical operational-script support must be separately reviewed before any such operation.
- Role strings in test fixtures, comments, display labels and sample data do not grant permissions. Actual role changes intentionally compare stored strings so representation changes invalidate sessions.

## Validation performed without a database

After inspecting the package script and test hooks, the following explicit backend selection was run; the package's full `npm test` was not run because it includes migration and database integration tests:

```text
node --test test/canonicalRoleCompatibility.test.js test/canonicalSocket.test.js test/authorizationService.test.js test/userAdministration.test.js test/authSession.test.js test/resourceScopeService.test.js test/directoryReminderPolicy.test.js test/permissionEndpoints.test.js test/coreBusinessAuthorization.test.js test/makerChecker.test.js test/remainingModulesAuthorization.test.js test/financeAuthorization.test.js test/errorSecurity.test.js
```

**83 passed, 0 failed, 0 skipped.** In-memory model stubs were used. The canonical-role tests check all 18 exact schema/resolver values, the eight assignable representations, denial of unsupported roles, equivalent legacy/canonical decisions for the four implemented identities, and an independent check of all 3,360 workbook cells. Super Admin count/policy and role-change/session behavior were tested with stubs. The local Socket.IO test uses real loopback sockets but stubs every model operation; it covers forged role/identity, legacy/canonical rooms and presence, role/account/session changes, local revocation and registry unavailability. It is not a real database or cross-process test. An initial run exposed a race in the test's disconnect listener; the test was corrected and the final run passed.

```text
node --test test/permissionModel.test.js test/permissionRendering.test.js
```

**19 passed, 0 failed**. These are model and server-rendering tests, not authenticated browser journeys. Frontend production build through the existing Vite binary passed, with the existing large-chunk warning. Temporary build output was removed.

`node --check` passed for 18 changed backend source/test files. Targeted backend ESLint (`no-unreachable`, `no-dupe-keys`, `no-constant-condition`) passed. Normal ESLint on the changed frontend pages reported three pre-existing `no-unused-vars` errors in Calendar/Report and one Dashboard hook-dependency warning. With `no-unused-vars` disabled it completed with the same warning; this is not a clean full lint result. `git diff --check` reported no whitespace errors, only line-ending notices.

Not run: `makerChecker.replica.integration.test.js` (including the new mixed-role concurrent deletion/deactivation/reassignment case), `socketSecurity.integration.test.js` (including canonical sessions), `leadIdentity.integration.test.js`, other database-backed tests, and all seed/migration/backfill/payment-index/procurement migration tests. The no-database instruction precludes real MongoDB assurance; no such tests were silently treated as passing.

## Deployment prerequisites and integrity

Before rollout, separately authorize and configure a dedicated disposable replica set; execute the guarded mixed-Super-Admin, Socket.IO and Lead identity integration suites, including concurrency and rollback. Review the additional registry-read load and ensure the existing registry/Role records are complete, active and match the workbook before deployment. Assignment to the remaining ten roles remains blocked pending explicit scope design and implementation. No migration or rollout has been performed.

The workbook SHA-256 remains `7922d804220ade8f22f0cd08fffe3d99961f48b887448650caeecf682afe62f3`; registry version is still `rbac-workbook-v1`, and all 3,360 workbook decisions were independently checked. No database was connected to; no account, role assignment, workbook, registry, dependency, commit or push was changed in this phase. Earlier-phase historical test-invocation uncertainty remains documented separately in the resource-scope foundation report.
