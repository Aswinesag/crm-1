# RBAC Phase 3.3.7 — Integration and regression report

Date: 2026-11-26. Workspace: `D:\crm`.

## Executive summary

**Not complete.** The reported Socket.IO impersonation vulnerability has been remediated and real-socket tests pass. The owner has resolved the Admin/Super Admin policy conflict by approving Option A; the corresponding restrictions have been removed and tested. The isolated replica-set suites, backend suite (with isolated integration suites run separately), and frontend production build pass. Frontend lint still fails. Other owner decisions remain unresolved; the full per-module HTTP role/session matrix and live provider behavior were not established. A passing test suite is not proof of complete RBAC coverage.

Corrected in this phase: persisted registry decisions are compared to the workbook and fail closed if altered; authentication database failures return a generic 503; deleted Lead listings and Lead assignment, deletion and quotation sending now use the existing Lead record scope. The workbook, snapshot version and role definitions were not modified.

## Scope, files and isolation

Inspected `server.js`, all mounted routers and their controllers, authorization/authentication middleware and services, models, existing tests, frontend API/socket consumers, Phase 2/3 documentation and the workbook. Existing worktree changes from prior phases were preserved.

Phase 3.3.7 changes: `backend/services/authorizationService.js`, `backend/middleware/auth.js`, `backend/controllers/leadController.js`, `backend/package.json` (test-script inclusion only), `backend/test/authorizationService.test.js`, `backend/test/authSession.test.js`, `backend/test/coreBusinessAuthorization.test.js`, `backend/test/remainingModulesAuthorization.test.js`, `backend/test/makerChecker.replica.integration.test.js`, new `backend/test/rbacDirectHttp.test.js`, and this report. No dependency was added.

Security-remediation changes: `backend/server.js`, `backend/services/socketSecurity.js`, `backend/middleware/errorHandler.js`, `backend/routes/auth.js`, `backend/routes/leads.js`, `backend/utils/leadQuotationFields.js`, `backend/controllers/authController.js`, `backend/controllers/userController.js`, `backend/controllers/leadController.js`, `backend/controllers/reminderController.js`, `backend/controllers/ticketController.js`, `backend/controllers/reportController.js`, the three dashboard controllers, `backend/controllers/vendor/vendorController.js`, `backend/controllers/procurementController.js`, `backend/controllers/quotationController.js`, `backend/test/socketSecurity.integration.test.js`, `backend/test/errorSecurity.test.js`, `backend/test/coreBusinessAuthorization.test.js`, `backend/package.json` (test script), `frontend/src/App.jsx`, `frontend/src/api/socketIO.jsx`, `frontend/src/components/Navbar.jsx`, and this report. Existing unrelated worktree changes were preserved.

Option A policy implementation changes: `backend/middleware/authorizeRoleAssignment.js`, `backend/services/userAdministrationService.js`, `backend/controllers/userController.js`, `backend/test/userAdministration.test.js`, `backend/test/makerChecker.replica.integration.test.js`, and this report. No dependency or existing user account was changed.

The integration runner verified a freshly created data directory, MongoDB process ID and replica-set identity at `127.0.0.1:37197` (`codexRbacValidation`). Each destructive suite used its own explicitly named disposable `codex-*-test` database. Cleanup hooks drop their database; their behavior and instance identity were checked before execution. Only MongoDB system databases remained after the suites; the verified process was stopped and its temporary data directory removed. No production or development database was connected to or modified. Provider and email interactions in tests are simulated; no real Razorpay transaction was initiated.

## HTTP endpoint inventory

The following is derived from the mounted Express router stacks in `backend/server.js`. **Session** means `protect`; all `module:action` entries are required in sequence. `conditional` is required only for the indicated body fields. Workflow status selections and ownership controls are detailed after the table. “May write” includes attempted writes or external side effects, not a claim that invalid requests succeed. GET endpoints are reads unless otherwise noted. This is an inventory of routes, not a claim that every role and error path was exercised end-to-end.

| Method | Route | Authentication and authorization / guards | Persistent state / effect |
|---|---|---|---|
| POST | `/api/auth/login` | no session/RBAC middleware | May write / external effect |
| GET | `/api/auth/logout` | session | Invalidates session |
| POST | `/api/auth/logout` | session | May write / external effect |
| GET | `/api/auth/me` | session | Read |
| POST | `/api/auth/forgot-password` | no session/RBAC middleware | May write / external effect |
| POST | `/api/auth/reset-password/:id/:token` | no session/RBAC middleware | May write / external effect |
| GET | `/api/users` | session; user_management:view | Read |
| POST | `/api/users` | session; user_management:create; role_permission_settings:assign when role supplied; target safeguards | May write / external effect |
| GET | `/api/users/self-or-subordinates` | session | Read |
| PUT | `/api/users/me` | session | May write / external effect |
| DELETE | `/api/users/me/avatar` | session | May write / external effect |
| PUT | `/api/users/:id` | session; user_management:edit; role_permission_settings:assign when role supplied; target safeguards | May write / external effect |
| DELETE | `/api/users/:id` | session; user_management:delete | May write / external effect |
| GET | `/api/users/trash` | session; user_management:view | Read |
| GET | `/api/leads` | session; leads:view | Read |
| POST | `/api/leads/upload-Leads` | session; leads:create; conditional quotations:create for imported quotation data | May write / external effect |
| POST | `/api/leads` | session; leads:create; conditional quotations:create | May write / external effect |
| PUT | `/api/leads/:id` | session; leads:edit; conditional quotations:edit | May write / external effect |
| PUT | `/api/leads/:id/delivery` | session; leads:edit; deprecated/410 | No write (410) |
| DELETE | `/api/leads/:id` | session; leads:delete | May write / external effect |
| POST | `/api/leads/:id/notes` | session; leads:edit | May write / external effect |
| GET | `/api/leads/engineers-with-task-count` | session; leads:view | Read |
| GET | `/api/leads/deleted-leads` | session; leads:view | Read |
| POST | `/api/leads/send-quotation/:id` | session; leads:edit; quotations:submit | May write / external effect |
| PUT | `/api/leads/update-assigned-to/:id` | session; leads:assign | May write / external effect |
| GET | `/api/leads/company/:company` | session; leads:view | Read |
| GET | `/api/logs` | session; audit_log:view | Read |
| PUT | `/api/logs/mark-all-read` | session; audit_log:edit | May write / external effect |
| GET | `/api/remainders` | session | Read |
| POST | `/api/remainders/addReminder` | session | May write / external effect |
| POST | `/api/tickets` | session; ticket_support:create | May write / external effect |
| GET | `/api/tickets/count` | session; ticket_support:view | Read |
| GET | `/api/tickets` | session; ticket_support:view | Read |
| PUT | `/api/tickets/:id` | session; ticket_support:edit | May write / external effect |
| GET | `/api/procurement/auto-pr` | session; purchase_requests:create; deprecated/410 | No write (410) |
| GET | `/api/procurement/all-pr` | session; purchase_requests:view | Placeholder: 501, no write |
| PUT | `/api/procurement/approve-pr/:id` | session; purchase_requests:approve | Placeholder: 501, no write |
| POST | `/api/materials` | session; products:create; deprecated/410 | No write (410) |
| GET | `/api/materials` | session; products:view | Read |
| GET | `/api/materials/search` | session; products:view | Read |
| GET | `/api/materials/:id` | session; products:view | Read |
| PUT | `/api/materials/:id` | session; products:edit; deprecated/410 | No write (410) |
| DELETE | `/api/materials/:id` | session; products:delete; deprecated/410 | No write (410) |
| POST | `/api/stock/in` | session; inventory_stock:create; deprecated/410 | No write (410) |
| POST | `/api/stock/out` | session; inventory_stock:create; deprecated/410 | No write (410) |
| GET | `/api/stock/transactions` | session; inventory_stock:view | Read |
| GET | `/api/alerts/low-stock` | session; inventory_stock:view | Read |
| GET | `/api/dashboard/summary` | session; inventory_stock:view; dashboard:view | Read |
| GET | `/api/dashboard/recent-transactions` | session; inventory_stock:view; dashboard:view | Read |
| GET | `/api/dashboard/stock-overview` | session; inventory_stock:view; dashboard:view | Read |
| GET | `/api/dashboard/top-materials` | session; inventory_stock:view; dashboard:view | Read |
| GET | `/api/dashboard/monthly-report` | session; inventory_stock:view; dashboard:view | Read |
| GET | `/api/dashboard/low-stock-list` | session; inventory_stock:view; dashboard:view | Read |
| POST | `/api/warehouses` | session; warehouse_store:create | May write / external effect |
| GET | `/api/warehouses` | session; warehouse_store:view | Read |
| GET | `/api/warehouses/:id` | session; warehouse_store:view | Read |
| PUT | `/api/warehouses/:id` | session; warehouse_store:edit | May write / external effect |
| DELETE | `/api/warehouses/:id` | session; warehouse_store:delete | May write / external effect |
| GET | `/api/inventory` | session; inventory_stock:view | Read |
| GET | `/api/inventory/transactions` | session; inventory_stock:view | Read |
| GET | `/api/inventory/audits` | session; stock_adjustment:view | Read |
| GET | `/api/inventory/reorder-alerts` | session; inventory_stock:view | Read |
| GET | `/api/inventory/warehouse/:warehouseId` | session; inventory_stock:view | Read |
| GET | `/api/inventory/:itemType/:itemId` | session; inventory_stock:view | Read |
| POST | `/api/inventory/stock-in` | session; inventory_stock:create | May write / external effect |
| POST | `/api/inventory/stock-out` | session; inventory_stock:create | May write / external effect |
| POST | `/api/inventory/transfer` | session; stock_transfer:create | May write / external effect |
| POST | `/api/inventory/audit` | session; stock_adjustment:create | May write / external effect |
| GET | `/api/vendors` | session; suppliers:view | Read |
| POST | `/api/vendors` | session; suppliers:create | May write / external effect |
| GET | `/api/vendors/:id` | session; suppliers:view | Read |
| PUT | `/api/vendors/:id` | session; suppliers:edit | May write / external effect |
| DELETE | `/api/vendors/:id` | session; suppliers:delete | May write / external effect |
| PUT | `/api/vendors/:vendorId/materials` | session; suppliers:edit; deprecated/410 | No write (410) |
| POST | `/api/vendor-materials` | session; suppliers:create; deprecated/410 | No write (410) |
| GET | `/api/vendor-materials` | session; suppliers:view | Read |
| GET | `/api/vendor-materials/material/:materialId` | session; suppliers:view | Read |
| GET | `/api/vendor-materials/vendor/:vendorId` | session; suppliers:view | Read |
| GET | `/api/vendor-materials/:id` | session; suppliers:view | Read |
| PUT | `/api/vendor-materials/:id` | session; suppliers:edit; deprecated/410 | No write (410) |
| DELETE | `/api/vendor-materials/:id` | session; suppliers:delete; deprecated/410 | No write (410) |
| POST | `/api/purchase-requisitions` | session; purchase_requests:create; conditional purchase_requests:submit | May write / external effect |
| GET | `/api/purchase-requisitions` | session; purchase_requests:view | Read |
| GET | `/api/purchase-requisitions/:id` | session; purchase_requests:view | Read |
| PUT | `/api/purchase-requisitions/:id/status` | session; purchase_requests:workflow; maker-checker(requestedBy) | May write / external effect |
| POST | `/api/purchase-requisitions/:id/rfq` | session; purchase_requests:create | May write / external effect |
| POST | `/api/rfqs` | session; purchase_requests:create | May write / external effect |
| GET | `/api/rfqs` | session; purchase_requests:view | Read |
| GET | `/api/rfqs/:id` | session; purchase_requests:view | Read |
| PUT | `/api/rfqs/:id/send` | session; purchase_requests:submit | May write / external effect |
| PUT | `/api/rfqs/:id/quotation` | session; purchase_requests:submit | May write / external effect |
| PUT | `/api/rfqs/:id/close` | session; purchase_requests:edit | May write / external effect |
| POST | `/api/rfqs/:id/purchase-order` | session; purchase_orders:create | May write / external effect |
| POST | `/api/purchase-orders` | session; purchase_orders:create | May write / external effect |
| GET | `/api/purchase-orders` | session; purchase_orders:view | Read |
| GET | `/api/purchase-orders/:id` | session; purchase_orders:view | Read |
| PUT | `/api/purchase-orders/:id/status` | session; purchase_orders:workflow; maker-checker(createdBy) | May write / external effect |
| POST | `/api/grns` | session; goods_receipt_grn:create | May write / external effect |
| GET | `/api/grns` | session; goods_receipt_grn:view | Read |
| POST | `/api/grns/:id/post` | session; goods_receipt_grn:submit | May write / external effect |
| POST | `/api/grns/:id/reverse` | session; goods_receipt_grn:edit | May write / external effect |
| GET | `/api/grns/:id` | session; goods_receipt_grn:view | Read |
| PUT | `/api/grns/:id` | session; goods_receipt_grn:edit | May write / external effect |
| DELETE | `/api/grns/:id` | session; goods_receipt_grn:delete | May write / external effect |
| GET | `/api/purchase-bills` | session; supplier_bills:view | Read |
| POST | `/api/purchase-bills/match-preview` | session; supplier_bills:create | Read / generate response |
| POST | `/api/purchase-bills` | session; supplier_bills:create | May write / external effect |
| GET | `/api/purchase-bills/:id` | session; supplier_bills:view | Read |
| PUT | `/api/purchase-bills/:id` | session; supplier_bills:edit | May write / external effect |
| DELETE | `/api/purchase-bills/:id` | session; supplier_bills:delete | May write / external effect |
| POST | `/api/purchase-bills/:id/submit` | session; supplier_bills:submit | May write / external effect |
| POST | `/api/purchase-bills/:id/rematch` | session; supplier_bills:edit | May write / external effect |
| POST | `/api/purchase-bills/:id/approve` | session; supplier_bills:approve | May write / external effect |
| POST | `/api/purchase-bills/:id/approve-exception` | session; supplier_bills:approve | May write / external effect |
| POST | `/api/purchase-bills/:id/reject` | session; supplier_bills:approve | May write / external effect |
| GET | `/api/accounts-payable/summary` | session; supplier_bills:view | Read |
| GET | `/api/accounts-payable/aging` | session; supplier_bills:view | Read |
| GET | `/api/accounts-payable` | session; supplier_bills:view | Read |
| GET | `/api/accounts-payable/:id` | session; supplier_bills:view | Read |
| GET | `/api/supplier-payments` | session; supplier_payments:view | Read |
| POST | `/api/supplier-payments/preview` | session; supplier_payments:create | Read / generate response |
| POST | `/api/supplier-payments` | session; supplier_payments:create | May write / external effect |
| GET | `/api/supplier-payments/:id` | session; supplier_payments:view | Read |
| POST | `/api/supplier-payments/:id/reverse` | session; supplier_payments:edit | May write / external effect |
| GET | `/api/stock-movements` | session; inventory_stock:view | Read |
| GET | `/api/stock-movements/:id` | session; inventory_stock:view | Read |
| GET | `/api/stock-movements/material/:materialId` | session; inventory_stock:view | Read |
| GET | `/api/dashboard/inventory` | session; inventory_stock:view; dashboard:view; products:view; warehouse_store:view; goods_receipt_grn:view; purchase_orders:view | Read |
| POST | `/api/stock-issues` | session; inventory_stock:create; deprecated/410 | No write (410) |
| GET | `/api/stock-issues` | session; inventory_stock:view | Read |
| GET | `/api/stock-issues/:id` | session; inventory_stock:view | Read |
| GET | `/api/erp-dashboard/summary` | session; dashboard:view; products:view; inventory_stock:view; suppliers:view; warehouse_store:view; purchase_orders:view | Read |
| GET | `/api/erp-dashboard/purchase-summary` | session; dashboard:view; purchase_requests:view; purchase_orders:view | Read |
| GET | `/api/erp-dashboard/warehouse-summary` | session; dashboard:view; inventory_stock:view; warehouse_store:view | Read |
| GET | `/api/erp-dashboard/top-vendors` | session; dashboard:view; suppliers:view; purchase_orders:view | Read |
| GET | `/api/quotations` | session; quotations:view | Read |
| POST | `/api/quotations/sendQuotation/:id` | session; quotations:submit | Placeholder: 501, no write |
| POST | `/api/payments/razorpay/order` | session; customer_payments:create | May write / external effect |
| POST | `/api/payments/razorpay/verify` | session; customer_payments:submit | May write / external effect |
| POST | `/api/payments/:id/reconcile` | session; customer_payments:approve | May write / external effect |
| GET | `/api/payments` | session; customer_payments:view | Read |
| POST | `/api/invoices` | session; invoices:create | May write / external effect |
| GET | `/api/invoices` | session; invoices:view | Read |
| GET | `/api/invoices/:id` | session; invoices:view | Read |
| PUT | `/api/invoices/:id` | session; invoices:edit | May write / external effect |
| DELETE | `/api/invoices/:id` | session; invoices:delete | May write / external effect |
| GET | `/api/subscriptions/plans` | session; customer_payments:view | Read |
| POST | `/api/subscriptions/plans` | session; customer_payments:create | May write / external effect |
| GET | `/api/subscriptions/reminders` | session; customer_payments:view | Read |
| POST | `/api/subscriptions/reminders/run` | session; customer_payments:submit | May write / external effect |
| GET | `/api/subscriptions` | session; customer_payments:view | Read |
| POST | `/api/subscriptions/purchase` | session; customer_payments:create; invoices:create | May write / external effect |
| POST | `/api/subscriptions/:id/renew` | session; customer_payments:create; invoices:create | May write / external effect |
| GET | `/api/product-settings/categories` | session; product_categories:view | Read |
| POST | `/api/product-settings/categories` | session; product_categories:create | May write / external effect |
| GET | `/api/product-settings/categories/:id` | session; product_categories:view | Read |
| PUT | `/api/product-settings/categories/:id` | session; product_categories:edit | May write / external effect |
| DELETE | `/api/product-settings/categories/:id` | session; product_categories:delete | May write / external effect |
| GET | `/api/product-settings/subcategories` | session; product_categories:view | Read |
| POST | `/api/product-settings/subcategories` | session; product_categories:create | May write / external effect |
| GET | `/api/product-settings/subcategories/:id` | session; product_categories:view | Read |
| PUT | `/api/product-settings/subcategories/:id` | session; product_categories:edit | May write / external effect |
| DELETE | `/api/product-settings/subcategories/:id` | session; product_categories:delete | May write / external effect |
| GET | `/api/product-settings/brands` | session; product_categories:view | Read |
| POST | `/api/product-settings/brands` | session; product_categories:create | May write / external effect |
| GET | `/api/product-settings/brands/:id` | session; product_categories:view | Read |
| PUT | `/api/product-settings/brands/:id` | session; product_categories:edit | May write / external effect |
| DELETE | `/api/product-settings/brands/:id` | session; product_categories:delete | May write / external effect |
| GET | `/api/product-settings/units` | session; product_categories:view | Read |
| POST | `/api/product-settings/units` | session; product_categories:create | May write / external effect |
| GET | `/api/product-settings/units/:id` | session; product_categories:view | Read |
| PUT | `/api/product-settings/units/:id` | session; product_categories:edit | May write / external effect |
| DELETE | `/api/product-settings/units/:id` | session; product_categories:delete | May write / external effect |
| GET | `/api/product-settings/hsn-codes` | session; product_categories:view | Read |
| POST | `/api/product-settings/hsn-codes` | session; product_categories:create | May write / external effect |
| GET | `/api/product-settings/hsn-codes/:id` | session; product_categories:view | Read |
| PUT | `/api/product-settings/hsn-codes/:id` | session; product_categories:edit | May write / external effect |
| DELETE | `/api/product-settings/hsn-codes/:id` | session; product_categories:delete | May write / external effect |
| GET | `/api/products` | session; products:view | Read |
| POST | `/api/products` | session; products:create | May write / external effect |
| GET | `/api/products/:id` | session; products:view | Read |
| PUT | `/api/products/:id` | session; products:edit | May write / external effect |
| DELETE | `/api/products/:id` | session; products:delete | May write / external effect |
| PATCH | `/api/products/:id/status` | session; products:edit | May write / external effect |
| GET | `/api/raw-materials` | session; products:view | Read |
| POST | `/api/raw-materials` | session; products:create | May write / external effect |
| GET | `/api/raw-materials/:id` | session; products:view | Read |
| PUT | `/api/raw-materials/:id` | session; products:edit | May write / external effect |
| DELETE | `/api/raw-materials/:id` | session; products:delete | May write / external effect |
| PATCH | `/api/raw-materials/:id/status` | session; products:edit | May write / external effect |
| GET | `/api/components` | session; products:view | Read |
| POST | `/api/components` | session; products:create | May write / external effect |
| GET | `/api/components/:id` | session; products:view | Read |
| PUT | `/api/components/:id` | session; products:edit | May write / external effect |
| DELETE | `/api/components/:id` | session; products:delete | May write / external effect |
| PATCH | `/api/components/:id/status` | session; products:edit | May write / external effect |
| POST | `/api/reports/preview` | session; reports:view; leads:view | Read / generate response |
| POST | `/api/reports/download/pdf` | session; reports:export; leads:export | Read / generate response |
| POST | `/api/reports/download/excel` | session; reports:export; leads:export | Read / generate response |

Additional server-level routes: `POST /api/payments/razorpay/webhook` is intentionally outside JWT RBAC, receives a bounded raw body and requires provider HMAC; it can update payment, invoice, subscription and audit state transactionally. `/uploads/*` is public static file delivery, originally mounted explicitly and used by avatar upload infrastructure; the directory contained two JPG files by metadata only, not content-inspected. The owner must decide whether such assets may be public. `GET /api` is a read-only health response, but the earlier `/api` Product Master router's global `protect` executes first, so it currently requires a session despite its apparent public definition. Reports also traverse this global session middleware before their own session middleware.

Additional restrictions: Lead lists and reports use role-dependent visibility; Lead modifications, deletion, assignment and quotation sending use record scope. The quotation create/edit conditional covers the explicit fields in `utils/leadQuotationFields.js`, including fields used by AddQuotation, and quotation statuses. Import checks all parsed rows before the first write. Ticket list/update is scoped to the user's tickets except Admin/Super Admin; activity-log read/read-receipt operations have their own visibility query. Self profile/avatar and self-or-subordinates are authenticated self-service (the latter currently returns only the current user). User creation always requires `role_permission_settings:assign`; update requires it if a role is submitted, with self-role-change and last-active-Super-Admin safeguards. There is no additional Admin-specific Super Admin target restriction. Reminders retain authenticated-only access and their existing ownership filter, pending owner mapping.

PR status: PENDING requires submit; APPROVED/REJECTED approve; CANCELLED edit. Approvals and rejections require persisted creator and submitter separation in the controller; historical missing identities fail closed. PO status: APPROVED requires approve, SENT submit, DRAFT/CANCELLED edit; approval requires persisted creator separation. Supplier-bill approve/reject requires persisted creator and submitter separation in the service. GRN posting uses submit; no new GRN maker-checker approval was invented. RFQ-generated PO cancellation remains blocked because safe allocation release is not implemented.

## Test results

- Focused authentication, scope and authorization tests: **27 passed, 0 failed**, including a real Express invoice route with invalid/expired/missing token, deleted/inactive/stale account, forged claims, unknown role and missing/failing registry; no invoice mutation occurred. The valid-grant path and other module routes are covered by existing mixed Express/controller/unit tests, not by this one HTTP matrix.
- Remediation focused authentication, administration, authorization, Lead and error tests: **43 passed, 0 failed** before the final additional placeholder test.
- Complete `npm test` after Option A: **96 tests, 85 passed, 0 failed, 11 skipped**. The 11 integration top-level cases were deliberately skipped in that invocation to prevent shared/test-URI cleanup collisions; all were run separately on fresh disposable databases.
- Eleven isolated integration files initially passed **49 tests, 0 failed, 0 skipped**, including 8 socket tests and 41 other replica-set tests. After adding connected-token-expiry and registry-unavailable socket tests, the socket suite was rerun separately: **10 passed, 0 failed, 0 skipped**. Counts include node:test parent and child tests and overlap named top-level cases. One intermediate socket run failed an offline-presence assertion using a fixed 250 ms delay under concurrent load; the test was changed to await the same event with a bounded five-second timeout and passed repeatedly afterward. This failure and correction are retained here rather than concealed.
- `npm run build` passed; Vite warned the main JavaScript chunk exceeds 500 kB.
- `npm run lint` failed: **74 errors and 5 warnings**, unchanged from the prior baseline. Focused lint of the three changed frontend files reports only the pre-existing unused catch variable in Navbar. Other examples include undefined setters in UserTable and a duplicate delivery-workflow key.

## Registry and role boundaries

A workbook-derived registry was inserted into the disposable test database, fetched back and independently checked cell-by-cell against all **3,360** workbook decisions (14 roles × 30 modules × eight actions); all matched, with 420 role/module entries. Workbook order and role/module labels were checked; existing shape tests check known keys, actions and duplicates, no inheritance, owner metadata, subscription mapping and exports. Runtime authorization now rejects a wrong checksum, modified boolean, extra decision, incomplete registry or inconsistent role with 503. Unknown role/module/action is denied. The new check reads the workbook from the project root at authorization time and caches its parsed matrix while validating the file checksum on requests: deploy the exact workbook with the server and monitor I/O/performance; missing/unreadable workbook fails closed. This dependency is an availability/deployment risk, not a live deployment validation.

Registry-level verification covers all 14 canonical roles. Actual `User.role` sessions remain limited to Super Admin, Admin, Coordinator and Engineer; the other ten roles were not migrated or end-to-end authenticated. Company-wide Manager scope is metadata, not a grant. Admin's matrix decisions and all workbook Export grants remain unchanged. **Policy conflict resolved:** owner-approved Option A removes the previous additional Admin-specific restrictions on assigning or modifying Super Admin accounts, subject to the canonical grants and universal safeguards.

## Authentication, finance and workflows

Session unit tests cover login, invalid/expired/deleted/inactive/stale sessions, password reset, logout, role change, deactivation and deletion; persisted-token and browser-wide journeys were not run against real users. The lookup-failure test confirms a generic 503. The Navbar uses POST logout. Legacy GET logout now requires a valid bearer token and invalidates the session too; unauthenticated legacy GET callers now receive 401 instead of misleading success.

The replica-set tests cover persisted PR submission and maker/submitter rejection, RFQ conversion races and forced rollback, PO approval/cancellation races, blocked RFQ-PO cancellation, draft/cancelled GRN rejection, duplicate GRN effects, bill creator/submitter checks, payable rollback and concurrency, and serialized SuperAdminGuard removal. RFQ/PR allocations remained intact on failed conversion and approval. No historical ownership was backfilled.

The payment test suite exercises raw HMAC webhook authentication with no JWT, invalid signatures, idempotent duplicate events, server-authoritative reconciliation, late captures, atomic Payment/Invoice/subscription finalization, forced rollback, and concurrent finalization using stubs and a real disposable database. Browser-supplied Paid status cannot bypass the tested signature check. This is not a real checkout or a production Razorpay health check.

Product/category, inventory, procurement, GRN, bills, payables and supplier-payment service/database lifecycle regressions ran in isolation. Invoice calculations and subscription date/reminder unit tests passed. Dashboard, ticket, audit and report route tests check middleware sequence, representative HTTP decisions and scope, including source-module grants. Actual browser-driven user journeys and every allowed/denied role for every endpoint remain untested.

## Thirty-module coverage status

“Partially covered” deliberately includes APIs with incomplete HTTP role/scenario or business-journey tests; it does not assert every operation is secure. The inventory shows known backend gates, not blanket completion.

| Workbook module | Status and limit |
|---|---|
| dashboard | Partially covered — multiple source grants and representative tests; not every role/endpoint combination. |
| products | Partially covered — CRUD/persistence and route wiring; incomplete role matrix. |
| product_categories | Partially covered — Product Settings APIs; incomplete role matrix. |
| customers | Not implemented — no independent backend master/API. |
| suppliers | Partially covered — vendor APIs and legacy read routes. |
| leads | Partially covered — scope fixes and routes tested; quotation/assignment field mapping needs review. |
| quotations | Partially covered — Lead-backed subset; independent lifecycle missing and standalone route is a placeholder. |
| sales_orders | Not implemented — no independent persistent workflow/API. |
| purchase_requests | Partially covered — PR/RFQ maker-checker and transactions; historical missing submitters fail closed. |
| purchase_orders | Partially covered — workflow, concurrency and allocation safeguards tested. |
| goods_receipt_grn | Partially covered — transactional posting/reversal, no invented approval workflow. |
| inventory_stock | Partially covered — inventory lifecycle; deprecated legacy writes remain blocked. |
| stock_transfer | Partially covered — existing transfer endpoint, not exhaustive HTTP role tests. |
| stock_adjustment | Partially covered — inventory audit endpoint, not exhaustive HTTP role tests. |
| warehouse_store | Partially covered — existing CRUD and transactional fixtures. |
| production | Frontend-only — no server authorization. |
| production_planning | Frontend-only — no server authorization. |
| work_orders | Frontend-only — no server authorization. |
| bom_engineering | Frontend-only — no server authorization. |
| dispatch | Frontend-only — browser/local state is not server authorization. |
| invoices | Partially covered — existing APIs, calculations and representative direct HTTP tests. |
| customer_payments | Partially covered — Razorpay and subscriptions mapped here; no live gateway test. |
| supplier_bills | Partially covered — matching, ownership and transactional approval tests. |
| supplier_payments | Partially covered — payable/allocation and reversal tests. |
| reports | Partially covered — source grants, export routing and lead visibility; not every role. |
| ticket_support | Partially covered — authenticated route/visibility tests; no full browser journey. |
| audit_log | Partially covered — activity log and receipts, not comprehensive immutable security audit. |
| user_management | Partially covered — approved Admin policy and universal session/last-active guards tested; coverage is not exhaustive. |
| role_permission_settings | Partially covered — role-assignment gate only; no standalone management API. |
| system_settings | Not implemented — no independent backend API. |

## Remaining risks and prerequisites

1. **Socket deployment limits:** session invalidation is immediate on the process handling a security-changing HTTP request; other processes revalidate before presence delivery and at a 15-second interval, not through a shared revocation bus. Multi-node presence aggregation, adapter behavior and browser reconnect flows have not been tested. No current business notification emitters were found. Any new emitter must revalidate session and recipient/resource permissions rather than directly broadcasting to a role room.
2. **Admin policy:** Option A is implemented and the conflict is resolved. Deployment must preserve the canonical registry and universal last-active-Super-Admin safeguards; account-administration audit coverage remains incomplete.
3. **Incomplete direct HTTP matrix:** missing/deleted/inactive/stale and infrastructure-failure scenarios were directly tested for an invoice representative, not across every backend module; other modules have varied combinations of route-wiring, controller and integration coverage. Full actual-server/session journeys remain necessary.
4. The quotation editor's explicit technical and commercial fields now require quotations:create/edit alongside leads:create/edit, including import preflight. Future new quotation fields must be added to the shared list. Whether setting a Lead's `Quotation Sent` status must itself require submit, or only the existing send endpoint should do so, needs an owner-approved lifecycle decision. No independent quotation lifecycle is claimed.
5. The global error handler and identified dashboard, Lead, reminder, ticket, report and vendor catch paths no longer return unexpected internal errors; representative injected-failure tests pass. Other controllers have structured business/validation error contracts that were not exhaustively penetration-tested; validate those responses before claiming complete sanitization.
6. Legacy GET logout now authenticates and revokes. `GET /api` is incidentally session-protected by router ordering. The legacy procurement list/approval and standalone quotation-send placeholders now return 501 instead of misleading 200 success. The older PurchaseRequest frontend calls the legacy procurement endpoints and will now see an explicit error; use the implemented Purchase Requisition workflow. Confirm deprecation/migration messaging with the owner.
7. Public static uploads and authenticated-only reminders require an owner-approved data/classification and authorization decision. Frontend-only Dispatch/Manufacturing, customers, sales orders, settings, independent quotations and comprehensive audit are not server-secured.
8. Current Role schema supports only four legacy session labels. Complete migration, 14-role end-to-end verification, frontend permission consumption, real-user browser journeys, live Razorpay test-mode validation, observability and load testing are separate prerequisites.

## Socket.IO remediation and verification

The root cause was that the old connection handler trusted `handshake.auth.userId` and `role` and joined the corresponding rooms without checking a session. The frontend now sends the existing bearer token in Socket.IO authentication. The same `verifySessionToken` routine used by HTTP checks signature, HS256, expiry and required claims; the server loads the User, checks active/deleted state, exact session version and one of the four supported role aliases, and derives ID and role only from that record. A generic handshake error is returned on failure. No token or handshake data is logged.

Each authenticated socket joins only `user:<its own database ID>` and, if its database role is Admin or Super Admin, its matching `role:<database role>`. The socket's own Socket.IO ID room is internal. There is no client join/leave or identity-change event handler. Client packets are session-revalidated. The only currently emitted business event is `userOnline`: per-user snapshots contain only the caller's own presence, while full snapshots and incremental presence updates go only to freshly validated Admin/Super Admin sessions that also pass `user_management:view`. The server validates before delivery; it does not broadcast presence blindly to role rooms. No emitters for the frontend's `leadUpdated`, `newLead`, `newLog`, `newUser`, `userUpdated`, or `engineerTaskCountsUpdated` listeners were found, so no such functionality was removed or claimed verified. Their eventual implementation must define resource-specific permissions.

Logout, password reset, role or active-state change and deletion revoke connected sockets in the process handling the committed change. Every protected presence delivery revalidates JWT, user state and session version, and an idle periodic check disconnects stale or expired sessions. Failed DB lookups fail closed. Reconnection must repeat authentication and cannot use a revoked token. This does not replace a cross-process revocation bus; see limitations above.

The isolated test starts an actual Socket.IO server with the same `configureSocketSecurity` wiring as `server.js`, mounts real auth and user routers, and connects real Socket.IO clients to a dedicated MongoDB replica set. It covers missing/malformed/invalid-signature/expired/tampered/unsupported-algorithm tokens, nonexistent/deleted/inactive/unknown-role users, stale versions, forged role and user claims, client identity-change and arbitrary/user/privileged-room join events, unauthorized receipt of room events, legitimate presence and disconnect notifications, GET/POST logout, role changes, deletion, deactivation, password reset, out-of-band revocation before delivery, connected-token expiry, fail-closed presence with an unavailable registry and reconnect with revoked tokens. No production server was launched or production data accessed.

## Owner decisions and other remediation findings

- The workbook grants Admin `role_permission_settings:assign` and `user_management:create`, `edit`, and `delete`. Previously `ASSIGNABLE_ROLE_KEYS_BY_ACTOR` blocked Admin from assigning Super Admin and `assertSuperAdminTargetAuthority` blocked Admin from modifying/deleting one; these were actor/target-role restrictions separate from the universal last-active-Super-Admin invariant. The owner explicitly approved **Option A**: remove the additional restrictions and rely on workbook grants, while retaining universal safeguards. That decision is now implemented; see the validation record below.
- The quotation editor demonstrably writes the technical offer fields now listed in `leadQuotationFields.js`. On JSON create/import, nonempty quotation data and quotation statuses require quotations:create; on update, any supplied quotation field (including a clear) or quotation status requires quotations:edit. Tests exercise the real create/update router ordering and representative technical fields, plus import fail-closed behavior for both in-memory and temporary-file uploads. The importer now reads the temporary file when the upload library supplies an empty data buffer. Sending through the Lead route retains leads:edit, quotations:submit and resource scope. Empty import template fields alone do not trigger the create check. A distinct quotation workflow remains unimplemented.
- The current frontend calls POST, not GET, logout. Both methods now require the authenticated session and revoke it; real HTTP/socket integration tests verify the legacy method.
- `/uploads` is an explicit unauthenticated static mount, and avatar infrastructure writes to `uploads/`; two legacy JPG file entries were observed, without reading contents. The code alone does not establish a privacy decision. **Owner decision needed:** classify existing and future uploads, decide whether public avatar URLs are intended, and specify protected delivery/retention before changing this route.
- `/api/remainders` remains authenticated-only with its existing user visibility behavior. **Owner decision needed:** choose an approved workbook module/action and scope for reminders, including standalone and Lead-linked records. No mapping was invented.
- Workbook integrity is checked by reading and hashing the authoritative root workbook on each authorization, while parsed reference decisions are cached by checksum. An unavailable, malformed or mismatched file fails closed; multiple permission checks and socket-presence delivery incur additional DB/workbook work. Deploy the exact approved workbook alongside backend code, verify packaging and read permissions, and performance-test this design. No deployment availability claim is made.

## Owner-approved Option A implementation and regression record

The owner explicitly approved Option A: an Admin may assign or modify Super Admin accounts whenever the workbook grants the relevant operations. The old actor-to-target allowlist and Super Admin target-role prohibition were removed. User routes still require `user_management:create`, `edit` or `delete` as appropriate; create and role-bearing updates additionally require `role_permission_settings:assign`. The role-assignment middleware verifies that its canonical authorization result matches the authenticated user's explicit legacy role alias, and the controller requires matching server-created authorization context for a role change. Supported role values, protected-field rejection and the existing self-role-change prohibition are retained. The concurrent last-active-Super-Admin guard and session-version/socket invalidation remain unchanged.

During the new real HTTP creation test, an initial run failed because the existing create validator rejected the required password field as protected. User creation now allows a password only in the create payload; generic updates still reject it and other protected fields remain rejected. The creation response omits the password hash. The failure was corrected and the real integration suite rerun successfully.

Validation in a fresh disposable localhost replica set:

- Focused administration, assignment, authentication and matrix tests: **40 passed, 0 failed**. They include Admin assignment when authorized, denied assignment when a resolver reports no grant, Coordinator and Engineer denials against actual workbook-derived decisions, forged role/permission fields, invalid roles, self-role changes, session invalidation and last-active protection.
- Real replica-set maker-checker/registry/HTTP suite: **9 passed, 0 failed, 0 skipped**, including Admin promotion, creation and editing of Super Admin users, rejection of Coordinator forgery, rejection of invalid roles and protected body fields, invalidation of the promoted user's old session, and concurrent Admin deletion versus demotion. The race yielded one 200 and one 409, with exactly one active Super Admin; subsequent deactivation and deletion of that last account both returned 409. The fixture also compared all **3,360 persisted test-registry decisions** against workbook cells.
- Real Socket.IO/session suite: **10 passed, 0 failed, 0 skipped**. The other nine isolated database suites also passed (**33 tests**). These counts include node:test parent and child tests and overlap the full suite's top-level tests.
- Full backend suite: **96 tests, 85 passed, 0 failed, 11 skipped** in the no-test-URI invocation. The 11 skipped database-dependent top-level cases all ran separately in dedicated disposable databases as described above. Frontend production build passed, with the existing large-chunk warning. Frontend lint was not rerun for this backend-only policy change; its previous recorded result was 74 errors and 5 warnings.
- Before and after this change the workbook SHA-256 was `7922D804220ADE8F22F0CD08FFFE3D99961F48B887448650CAEECF682AFE62F3`; no workbook, `rbac-workbook-v1` definition, 3,360-decision snapshot, existing user role assignment, production/development data or business workflow was modified. The isolated registry and user fixtures were deleted with their disposable test database, the verified server was stopped, and its temporary directory removed. No commit or push was performed.

Phase 3.3.7 remains **not complete** pending review of its other acceptance criteria and limitations above, including public-upload and reminder owner decisions, the full direct-HTTP role matrix, frontend permission integration, complete security auditing, multi-node session/presence behavior, workbook deployment/performance and live-provider/browser validation.

## Safeguards

No workbook, canonical permissions, registry version, role assignment, real user account, production/development record, dependency or lockfile was intentionally changed. No historical records were backfilled. No commit or push was performed. The persisted matrix comparison applies to the isolated test snapshot, not an uninspected production database.

