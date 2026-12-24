# POL-04 and POL-06 implementation report

Date: 2026-12-24. Status: **POL-04 PARTIAL; POL-06 PARTIAL.** This is not a deployment or acceptance certification.

## A. Summary

Explicit warehouse–item assignments, bounded-user first Stock In, assignment-aware inventory reads, and a management interface have been implemented. A conservative centralized reference check prevents hard deletion through the modified master-data routes. Neither policy is complete: see the remaining gaps before deployment.

The referenced `docs/RBAC_POLICY_GAPS_2026_12_24.md` was not present in this checkout. Work used the policy text in the task and the repository's current implementation. No former-intern repository was inspected.

## B. POL-04: warehouse–item assignments

- `WarehouseItemAssignment` stores scalar warehouse and item references, canonical item type, status, actor/timestamps, deactivation details and a guard version. Its deterministic string `_id` combines warehouse, type and item; MongoDB's built-in unique `_id` index prevents concurrent duplicate identities without installing an index or migrating existing data.
- `/api/warehouses/:id/items` supports paginated listing and creation; `/:itemType/:itemId` supports detail, deactivation and reactivation. Company-scoped management requires `warehouse_store:assign`, `products:assign`, and the warehouse, product and product-category view grants. Reads require those source view grants and company source scopes. Membership does not grant assignment authority. Unknown/prototype item types, malformed IDs, unknown body fields and caller-supplied audit actors are rejected. Create/reactivate lock active item and warehouse documents in a transaction. Deactivation preserves balances and ledger rows.
- `/api/inventory/assignment-options` returns a minimal paginated assignment/item projection to a warehouse member for an active authorized warehouse; it is not a Product Master grant. No user or commercial fields are populated.
- For bounded users, Stock In, Stock Out and audit require a current session, active membership, warehouse and item, and a transactional write guard on the active assignment. First Stock In can create a balance atomically with its receipt and ledger only after the assignment exists and the unique balance index is available. An existing balance does not create an assignment. Company-wide stock paths retain their existing behavior.
- Bounded overview, warehouse/item details, reorder, stock metrics and warehouse summaries start with active assignments filtered by trusted warehouse membership in MongoDB. Missing balances count as zero; inactive assignments and items are excluded. Ambiguous multiple matching scalar balance rows or a nonnumeric matching balance are omitted rather than interpreted as zero. Historical transaction views remain independent of current assignment state. Company-wide reads are unchanged.
- The assignment interface is available in warehouse settings to authorized company-scope actors. Bounded Stock In/Out/audit selectors load assigned items for the selected warehouse, with pagination. It has not been tested in an authenticated browser. The assignment list currently displays item IDs rather than fully resolved item names.
- Transfers were not modified to require assignments, and never create assignments in the new code. The existing transfer membership, session, atomicity and idempotency implementation is retained. The required source/destination assignment compatibility rule remains unresolved; do not treat transfer eligibility as POL-04-complete.
- No historical assignment backfill or reconciliation report was created. Consequently existing balances without an explicit active assignment no longer appear in bounded current-stock/low-stock views and bounded stock mutations will fail until an authorized actor explicitly assigns the item. Historical ledger views and the underlying balances are retained. This is an operational deployment prerequisite, not evidence that all existing warehouse–item relationships have been reconciled.

## C. POL-06: reference lifecycle

`referenceProtectionService` checks persisted IDs before allowing hard-delete attempts through the modified category, subcategory, brand, unit, HSN, warehouse and vendor routes:

| Entity | Reference checks currently implemented |
| --- | --- |
| Category | Subcategory and product/raw-material/component category |
| Subcategory; brand | Product subcategory; product brand |
| Unit; HSN | Product/raw-material/component unit; HSN code |
| Warehouse | Membership, assignment, balance, inventory ledger/audit, purchase order and GRN |
| Vendor | RFQ vendor list and quotation, purchase order, GRN, supplier bill, accounts payable and supplier payment |

Referenced records return `409 ENTITY_REFERENCED` without document contents. The response currently does **not** identify the referring document type. Because not all existing reference writers participate in a common transactional guard, a scan finding no reference returns `503 REFERENCE_INTEGRITY_UNAVAILABLE`; **even an unreferenced record cannot currently be hard-deleted through these routes**. This intentional fail-closed behavior is a compatibility limitation and avoids an unsafe check-then-delete race. Relevant `view` permissions were added alongside existing edit/delete checks. Product/raw-material/component deletion was already soft deactivation; a focused synthetic test confirmed historical PO and balance preservation for a raw material.

This is not complete reference integrity. GRN and purchase-bill draft deletion and invoice deletion are not covered by the new service, nor are all source-document, item-line and snapshot relationships proven. Existing master-data deactivation paths do not all record actor/time or coordinate transactionally with every PR, RFQ, PO, GRN or other reference creator; an inactive source may still race a writer. Existing company-wide transaction paths and vendor/warehouse/category lifecycle behavior require further investigation and coordinated guards before POL-06 can pass. Reference lookup indexes and potentially expensive scans need an operational review; no indexes were added. HSN and any other entity lacking a suitable inactive lifecycle need a compatible design. No history was rewritten or cascade-deleted.

## D. Preservation regressions

The focused mock/loopback suite below passed tests covering existing reminder recipient and Lead-linked reminder policy, resource scope, maker-checker and finance authorization. It is not proof of every POL-01/02/03/05 scenario against MongoDB. No reminder, scheduler, email, Razorpay, finance transaction, maker-checker, workbook or role-assignment logic was intentionally changed. Additional real-database procurement, finance and reminder regressions remain necessary.

## E. Executed tests and results

Database tests used a dedicated local single-node replica set, `codexRbac14Lifecycle`, port `39284`, process `10556`, directory `D:\crm\.tmp-rbac14-lifecycle-39284`, database `codex-rbac14-lifecycle-test`. Each fixture checked the exact URI, PID, port, replica name, data directory, writable primary, database name and absence of existing collections before writes; it used synthetic records and dropped only that verified test database. The disposable process was stopped and its verified temporary directory removed. No development or production database was used.

| Type | Command, run from the indicated directory | Actual outcome |
| --- | --- | --- |
| Real replica, backend | Set `RBAC14_LIFECYCLE_PID=10556` and `RBAC14_LIFECYCLE_URI=mongodb://127.0.0.1:39284/codex-rbac14-lifecycle-test?replicaSet=codexRbac14Lifecycle`, then `node --test test/warehouseItemAssignmentMongo.integration.test.js` | **1 passed, 0 failed, 0 skipped**. This one integration test contains multiple assertions: authorization, invalid types/IDs and inactive sources, concurrent duplicate creation, no implicit creation, zero-balance overview/reorder/detail, deactivation/reactivation, a paused Stock In versus deactivation race, rollback of ledger/balance, an Admin permission-override revocation, synthetic vendor/warehouse/category/unit delete conflicts and historical preservation. It does not cover every entity or lifecycle race. |
| Real replica, backend | Same environment, `node --test test/inventoryScopedReadsMongo.integration.test.js` | **1 passed, 0 failed, 0 skipped** in final run. Includes synthetic 14-role inventory checks, warehouse scope, permission revocation, mutation and transfer idempotency/concurrency scenarios. Initial run failed (0 vs 2 reorder rows) because the old fixture relied on balances implying assignments; the fixture was updated to create three explicit assignments and assertions retained. |
| Mock/loopback, backend | `node --require ./test/helpers/mockEmptyPermissionConfiguration.js --test test/phase62MasterSecurity.test.js test/coreBusinessAuthorization.test.js test/remainingModulesAuthorization.test.js test/directoryReminderPolicy.test.js test/resourceScopeService.test.js test/makerChecker.test.js test/financeAuthorization.test.js` | **43 passed, 0 failed, 0 skipped**. These are not real MongoDB validation. |
| Frontend Node tests | `node --test test/permissionModel.test.js test/permissionRendering.test.js test/sessionRecovery.test.js` | **31 passed, 0 failed, 0 skipped**; not browser journeys and not targeted tests of the new assignment component. |
| Frontend lint | `node node_modules/eslint/bin/eslint.js src/components/WarehouseItemAssignments.jsx src/components/ProductSettingPage.jsx src/pages/inventory/InventoryWorkspace.jsx src/services/inventoryService.js` | Exit 0, no findings. |
| Backend syntax | `node --check` on the 16 changed/new backend source files | Exit 0. This is syntax validation, not backend lint. |
| Frontend build | `node node_modules/vite/bin/vite.js build` | Exit 0; 2,452 modules transformed. Large-chunk warning remains. `npm run build` initially failed because npm attempted to resolve an inaccessible `C:\Users\Aswin` path; direct local Vite invocation succeeded. |

The full backend suite, exhaustive lifecycle/reference cases, frontend assignment interaction tests, and authenticated browser acceptance were **not run**. No test was described as passed unless actually executed. No browser acceptance was attempted, as instructed. Tests not explicitly listed above are unverified, including reference-creation versus vendor/warehouse/product deactivation races and complete old-data reconciliation.

## F. Remaining gaps and deployment prerequisites

1. Decide and implement the transfer source/destination assignment compatibility rule without changing existing company-scope behavior or inferring history.
2. Provide a reviewed, read-only reconciliation of existing balances and malformed/duplicate relationships. Plan explicit administrator assignment before enabling the bounded-user changes; do not backfill without separate authorization. Ensure the existing unique balance index is present in the deployment; no index migration was run.
3. Complete the POL-06 relationship inventory and cover remaining hard-delete endpoints. Coordinate **all** relevant reference writers and deactivation paths using existing transaction conventions, with actor/timestamp and authorization as appropriate. Define an inactive lifecycle where absent. Test creation/deactivation and creation/deletion races, rollback and historical display with a disposable replica.
4. Review the deliberate `503` on all unreferenced master hard deletes, user-facing deactivation flows, safe reference-type messages and query/index performance.
5. Add focused browser-free frontend tests for assignment selectors, pagination, stale account/session state and lifecycle errors; later perform separately authorized browser acceptance. Run the remaining procurement, finance, reminder and lifecycle regression suites safely.
6. This work does not establish exhaustive 14-role × endpoint × action certification. No policy was promoted to PASS.

## G. Files changed or added

Backend controllers: `backend/controllers/productSettingsController.js`, `backend/controllers/scopedInventoryReadController.js`, `backend/controllers/vendor/vendorController.js`, `backend/controllers/warehouseItemAssignmentController.js` (new).

Backend model: `backend/models/WarehouseItemAssignment.js` (new).

Backend routes: `backend/routes/inventoryRoutes.js`, `backend/routes/productMasterRoutes.js`, `backend/routes/productSettingRoutes.js`, `backend/routes/vendor/vendorRoutes.js`, `backend/routes/warehouseRoutes.js`.

Backend services: `backend/services/canonicalInventoryService.js`, `backend/services/referenceProtectionService.js` (new), `backend/services/resourceScopeService.js`, `backend/services/warehouseItemAssignmentService.js` (new), `backend/services/warehouseScopedMutation.js`, `backend/services/warehouseScopedTransfer.js`.

Tests: `backend/test/inventoryScopedReadsMongo.integration.test.js`, `backend/test/warehouseItemAssignmentMongo.integration.test.js` (new).

Frontend: `frontend/src/components/ProductSettingPage.jsx`, `frontend/src/components/WarehouseItemAssignments.jsx` (new), `frontend/src/pages/inventory/InventoryWorkspace.jsx`, `frontend/src/services/inventoryService.js`.

Documentation: `docs/RBAC_POL_04_06_IMPLEMENTATION_REPORT.md` (new).

## H. Safety confirmation

Workbook SHA-256 after work: `7922d804220ade8f22f0cd08fffe3d99961f48b887448650caeecf682afe62f3`. Registry source still declares `rbac-workbook-v1`; neither workbook nor registry source/decisions was modified. No live database or live data was accessed, no historical backfill performed, no real email sent, no dependency installed, and no commit or push made. Initial `git status --short` was empty; no pre-existing uncommitted changes were overwritten. Synthetic fixture overrides and accounts existed only in the disposable database and were removed with it.

## I. Final status

- **POL-04: PARTIAL** — core explicit assignment and bounded stock flows implemented and exercised, but transfer compatibility, reconciliation and complete UI/security coverage remain open.
- **POL-06: PARTIAL** — modified master hard-delete routes fail closed, but complete lifecycle/reference coverage and cross-workflow concurrency are not established.
