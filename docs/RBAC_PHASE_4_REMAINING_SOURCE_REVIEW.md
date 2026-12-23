# Phase 4 — Remaining RBAC frontend source review

## Scope and method

Source review of `D:\crm`, including the requested route and permission model, provider, layout, sidebar, user administration, matrix rendering and permission endpoint tests, plus their relevant route, controller and test integrations. This is not an exhaustive review of every page. No production or development database was accessed, and no application code, configuration, permissions, dependencies, accounts or workbook was changed. No browser, full test suite or backend integration suite was run during this review.

Two isolated, read-only Node probes exercised the existing route helper and matrix parser using synthetic inputs; the matrix probe read the local authoritative workbook to construct its fixture. These are not end-to-end browser or database tests. Severity describes the current observed impact, not an assumption that client checks secure server data.

## Verified defects

### 1. Trailing slashes bypass stricter frontend route checks — Medium

**Location:** `frontend/src/permissions/routePermissions.js:31`, `:38-48`; `frontend/src/permissions/RouteBoundary.jsx:8-11`; `frontend/src/pages/CreateUser.jsx:54-55`, `:79`.

**Explanation:** `routeModule` uses React Router's matching, which accepts a trailing slash, but the additional action checks compare the unnormalized pathname to exact strings. Consequently, a create route with a trailing slash falls through to its module's `view` check. The server still independently authorizes protected API calls; this is not evidence of a server-side privilege escalation. However, the create-user page also includes an image upload to Cloudinary before its user-creation API call, so the UI should not rely on the API to prevent all preliminary side effects.

**Reproduction:** With a synthetic `can` granting only `user_management:view`, the route helper returns `false` for `/createUser` and `true` for `/createUser/`. The same pattern applies to the exact-match create/inventory/ticket checks. React Router accepts the matching trailing-slash path. A user with only view access can therefore reach the corresponding form through that URL; the backend must still reject unauthorized mutations.

**Recommended correction:** Normalize pathnames consistently before both matching and special-case checks, or attach requirements to matched route patterns rather than raw strings. Test slash, case and nested variants for each special route. Keep backend authorization authoritative and guard pre-request side effects.

### 2. Returns controls do not use action permissions — Medium

**Location:** `frontend/src/permissions/routePermissions.js:17`; `frontend/src/pages/ReturnsAndReplacements/Returns.jsx:133-140`, `:166-175`, `:268`, `:349-351`, `:381`.

**Explanation:** `/returns` requires only `dispatch:view`, while create, status-change and delete controls and their handlers do not consult `dispatch:create`, the appropriate status action, or `dispatch:delete`. The current component uses sample data and React state, not a server-backed business record; changes do not survive a remount. This is an action-level UI inconsistency, not demonstrated unauthorized database access. The exact permission for each status transition needs an approved mapping rather than an invented one.

**Reproduction:** Supply a snapshot with `dispatch:view` but no `dispatch:delete` or create grant (the workbook-derived Engineer decisions have view but not create/delete). Open `/returns`: the create and delete controls and status selector remain available and mutate the displayed local state.

**Recommended correction:** Apply the approved action mappings to controls and handlers, including status transitions; preserve a view-only mode. If persistence is later implemented, enforce those actions on the server as well. Add negative action-visibility tests.

### 3. Matrix parser accepts invalid display metadata — Medium

**Location:** `frontend/src/permissions/permissionModel.js:20-32`; `frontend/src/pages/PermissionManagement.jsx:19`; `frontend/src/permissions/MatrixTable.jsx:4-5`.

**Explanation:** `parseMatrix` checks version, cardinality, unique keys, 420 role/module rows, references and boolean decisions, but does not validate the display metadata consumed by the page. A successful response with a null module `displayName` passes parsing; the subsequent `.toLowerCase()` throws during render instead of displaying the unavailable state. Other invalid key or label types are likewise insufficiently constrained. The normal backend registry is independently validated, so this is a malformed-response robustness defect, not evidence of a permitted registry modification.

**Reproduction:** Build a valid in-memory workbook-derived response, set `data.modules[0].displayName = null`, and call `parseMatrix({success:true,data})`: the probe accepted it. Rendering `PermissionManagement` then evaluates `null.toLowerCase()`.

**Recommended correction:** Strictly validate array types, nonempty string keys and display names, and any metadata consumed by the UI before setting ready state; retain complete, unique role/module/action decisions. Fail closed with a recoverable error and add malformed-metadata tests. Do not create a competing hard-coded permission matrix.

### 4. Permission matrix cannot retry in place — Medium

**Location:** `frontend/src/pages/PermissionManagement.jsx:11-21`.

**Explanation:** The matrix request runs once on mount; failures leave a static denied/unavailable message with no retry. Provider focus refresh refreshes the effective snapshot, not this page's matrix. The separate `RouteBoundary` retry therefore does not repair an independently failed matrix request.

**Reproduction:** Let the effective snapshot load, then make the first `/auth/permissions/matrix` request return a transient 503. Restore the endpoint while leaving the page mounted: the unavailable message remains until navigation/remount or page reload.

**Recommended correction:** Provide an explicit matrix retry that resets loading and reruns the matrix request, with unmount/race protection. Preserve a distinct 403 state and test recovery without navigation.

### 5. Unchanged active-state field causes unnecessary socket revocation — Medium

**Location:** `frontend/src/components/UserTable.jsx:96-97`; `backend/controllers/userController.js:111-113`, `:122`, `:131`; `backend/services/socketSecurity.js:100-101`; `frontend/src/api/socketIO.jsx:15-16`; `frontend/src/permissions/PermissionContext.jsx:34`.

**Explanation:** Every user edit sends `isWork`, even when unchanged. Although `sessionVersion` increments only for a real role/active-state change, the controller revokes sockets whenever the field is present. A connected target receives a server disconnect, which the frontend treats as session expiry and logs the user out. This is not a bypass of Option A, but it affects normal user administration and can log out an administrator editing their own non-security details.

**Reproduction:** While a target has an active socket, edit only their name or email through `UserTable`, leaving active status unchanged. The payload still contains `isWork`; after a successful update the server disconnects the target socket and the client clears its session.

**Recommended correction:** Send only changed fields and align socket revocation with actual committed security changes; retain session-version invalidation and revocation for real role changes, deactivation and other required security events. Add unchanged-field and real-change regression tests.

### 6. A failed preload suppresses other authorized data — Low

**Location:** `frontend/src/components/Layout.jsx:91-115`; `frontend/src/api/fetchdata.jsx:13-25`, `:55-63`, `:77-84`.

**Explanation:** Leads, engineer counts and reminders are awaited serially in one `try`, and the authorized users fetch begins only afterward. A failed earlier request prevents later, independent requests from starting. This is a data availability issue rather than a permission bypass.

**Reproduction:** With a ready snapshot granting `leads:view` and `user_management:view`, make the leads request fail. The reminders and users requests are never made despite being independent. A reminders failure similarly prevents the users fetch.

**Recommended correction:** Isolate independent request failures or use independently handled parallel requests, while retaining the existing permission checks and unmount protection. Test one failing request alongside successful authorized requests.

### 7. Self-route casing differs from router matching — Low

**Location:** `frontend/src/permissions/routePermissions.js:31-33`; `frontend/src/App.jsx:543`, `:583`.

**Explanation:** The `/profile` and `/calendar` self-route exceptions are case-sensitive exact comparisons, unlike the default case-insensitive React Router matching used for other route patterns. Trailing slashes are also not accepted by this exception.

**Reproduction:** The route helper returns no module and denies `/Profile`, despite React Router matching the profile route; `/profile/` and corresponding calendar variants have the same inconsistency.

**Recommended correction:** Resolve self routes with the same canonical matching/normalization used for all routes, without assigning an unapproved workbook module.

### 7a. User creation silently drops the selected profile image — Low

**Location:** `frontend/src/pages/CreateUser.jsx:49-64`, `:73-82`; `backend/services/userAdministrationService.js:28`, `:68-73`; `backend/controllers/userController.js:29`, `:44-51`.

**Explanation:** The creation form uploads a selected image and sends its URL as `avatar`, but the backend creation allowlist omits that field and the controller does not persist it. An otherwise successful authorized user creation therefore silently loses the selected image and can leave an unused external upload. This is a user-administration integration defect, not an Option A permission failure.

**Reproduction:** In an isolated test, submit an otherwise valid authorized create-user request with an `avatar` URL: `validateCreatePayload` removes the field, and the controller creates the account without it. The source shows the image upload occurs before that request.

**Recommended correction:** Decide whether avatar-on-creation is supported; if so, validate and explicitly permit the field and persist it safely, with a matching test. Otherwise remove the misleading creation upload control. Preserve existing security-sensitive field restrictions.

## Potential risks and coverage gaps

### 8. Signed-out boundary can show an indefinite loading state — Low, latent integration risk

**Location:** `frontend/src/permissions/RouteBoundary.jsx:9`; `frontend/src/App.jsx:156-157`; `frontend/src/components/Layout.jsx:133`.

**Explanation:** `signed-out` is displayed as “Loading permissions” with no redirect or recovery. The current normal application route is nested below `App`'s `currentUser` redirect, so source review does **not** establish that ordinary signed-out navigation gets stuck there. The defect becomes observable if the boundary is mounted directly or remains mounted with a signed-out provider.

**Reproduction:** Render `RouteBoundary` under a provider returning `status: 'signed-out'`, outside the current parent redirect; it renders loading indefinitely. Normal signed-out visits through `App` should instead be checked for the existing `/login` redirect.

**Recommended correction:** Handle `signed-out` explicitly with the established login redirect or an appropriate signed-out message, and cover both standalone boundary and real nested logout paths in browser tests.

### 9. Background refresh temporarily retains old UI grants — Low, documented design risk

**Location:** `frontend/src/permissions/PermissionContext.jsx:14-21`, `:27`, `:33-39`; `frontend/src/api/axiosInstance.jsx`.

**Explanation:** Focus-triggered background refresh intentionally leaves the previous ready snapshot visible until the request resolves. If it hangs, the UI can remain stale for the duration; on a reported error the provider clears it. This is already documented in the Phase 4 report. Authenticated backend endpoints and session-version checks remain authoritative; browser-only prototype actions have no equivalent server boundary.

**Reproduction:** Load a granted snapshot, change the server-side session or registry state in a controlled test, then focus the window while delaying the permission response. Existing UI grants remain visible until the request completes or fails. No such state change was performed in this review.

**Recommended correction:** Decide and document the maximum acceptable staleness; add a bounded request timeout and explicit stale/revalidation behavior as appropriate, preserving active-form usability where required. Test delayed responses, revocation and offline recovery without treating UI visibility as backend authorization.

### 10. Calendar retains a hard-coded role filter — Medium, policy/mapping risk

**Location:** `frontend/src/components/CalendarComponent.jsx:15-16`, `:25-30`; `frontend/src/permissions/routePermissions.js:32`; `frontend/src/components/Layout.jsx:100`.

**Explanation:** Calendar routing is intentionally authenticated/self-scoped pending an approved reminder mapping, but calendar event presentation depends on the Redux role name: only Admin, Super Admin and Engineer pass the filter. Coordinator events are filtered out. This is a real hard-coded role-based presentation decision; whether it violates the intended reminder ownership policy cannot be determined without that policy. It is not a canonical permission check or a server authorization boundary.

**Reproduction:** In a controlled component test, provide an upcoming reminder and an authenticated Coordinator: the filter returns no events; using an Engineer with the same reminder passes it.

**Recommended correction:** Obtain the intended reminder ownership/visibility policy, then implement it using supported server-side resource scoping and an approved UI mapping; do not infer a new role hierarchy. Add role and ownership tests.

### 11. Permission endpoint tests leave end-to-end cases unproved — Medium, test coverage risk

**Location:** `backend/test/permissionEndpoints.test.js:10-42`; complementary tests in `backend/test/authSession.test.js:73-95`, `backend/test/authorizationService.test.js:56-100`, `backend/test/rbacRegistry.test.js:33-52`.

**Explanation:** The endpoint test covers a missing token on the snapshot endpoint, forged query role/user ID, a session-version role change, missing registry, unknown role, expected counts and checks every returned row/action against the same workbook-derived registry helper. It does not independently prove that every distinct role/module pair occurs exactly once at the HTTP boundary: a duplicate row replacing a missing row can preserve the count and satisfy the per-returned-row loop. It also does not exercise unauthenticated matrix access, invalid/expired tokens at both routes, forged body/header/identity claims, inactive/mismatched/tampered registry and role records through both endpoints, or a known valid role lacking matrix view. Some underlying authentication, registry tampering and independent workbook-cell comparisons are covered separately by the complementary unit tests cited above; do not characterize those concerns as entirely untested.

**Reproduction:** Reason about a synthetic matrix response in the endpoint test with one valid role/module row duplicated and another omitted: length and each returned decision can still pass the current assertions. Review the test's single missing-token request and mocked failure cases for the other coverage gaps.

**Recommended correction:** Assert exact unique role/module/action key sets and every expected Cartesian pair, independently compare endpoint cells with authoritative workbook-derived expectations, and add route-level authentication, forged-input, role-change and registry/role failure scenarios. Use isolated mocks or disposable test fixtures, never mutate the approved workbook or real role assignments to create a denied case.

### 12. Legacy wrapper is not itself an authorization boundary — Low, maintenance risk

**Location:** `frontend/src/components/ProtectedRoute.jsx:3-5`; `frontend/src/App.jsx:156-157`, `:195-235`; `frontend/src/components/Layout.jsx:142-143`.

**Explanation:** `ProtectedRoute` simply returns its children. Currently nested routes are covered by `App` authentication and the `Layout` boundary; no current bypass is established solely by this wrapper. A future route mounted outside that parent could misleadingly appear protected.

**Reproduction:** Render the wrapper by itself around a component while signed out: it renders the child. Under the current application parent, the outer auth and route boundaries apply.

**Recommended correction:** Make the reliance on the parent boundary explicit in route architecture and regression tests, or consolidate on an actually enforcing wrapper without creating competing role rules.

## Integration and policy assessment

- `PermissionProvider` obtains `/auth/permissions`, validates the snapshot and associates it with the current user; `usePermissions` consumes that context. `Sidebar` uses the same `can` and `routeVisible` helper as `RouteBoundary`. Non-ready states hide the nested application, except for the documented signed-out and background-refresh nuances. Unknown routes fail closed; some existing routes without approved mappings, such as finance prototypes, are deliberately unavailable rather than automatically granted. Nested current routes are under the `Layout` boundary.
- User administration uses `user_management` create/edit/delete grants and the additional `role_permission_settings:assign` check for assignment. The supported four-value selector includes Super Admin; there is no frontend Admin-specific denial of Super Admin targets. Backend user routes enforce the applicable workbook permissions and assignment middleware; self-role-change, last-active-Super-Admin, concurrency and session controls remain server responsibilities. The four-role allowlist is a backend compatibility constraint, not 14-role permission inheritance. Badge colors in `UserTable.jsx:234-247` and role filtering in `Users.jsx:90-101` / `Report.jsx:40-42` are presentation/filter choices, not authorization grants.
- `PermissionManagement` offers role selection and module search; `MatrixTable` renders grant/deny text only. The inspected permission endpoints are GET-only and the inspected frontend contains no permission-editing controls. This is distinct from the separately authorized ability to assign supported user roles.
- Cross-check of the three supplied earlier findings: signed-out handling is **confirmed in the component but latent in the current parent routing**; insufficiently strict matrix metadata validation is **confirmed**; absence of in-place matrix retry is **confirmed**. No separate prior Phase 4 source-review document was found under `docs`; this cross-check uses the three concerns supplied in the request and the current source.
- Existing unit coverage does not substitute for a real browser review of navigation, failures, switching accounts, role revocation, concurrent requests and local-only pages. No permission decisions or role assignments were changed or inferred in this review.
