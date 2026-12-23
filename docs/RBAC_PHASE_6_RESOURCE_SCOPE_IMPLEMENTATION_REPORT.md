# Phase 6 — Resource-scope implementation: partial, rollout OPEN

## Outcome and safety boundary

**The requested 14-role implementation is not complete. Do not enable the ten new roles.** This change adds bounded Lead predicates for Sales Manager and Sales Executive, and an own-ticket predicate for Ticket Support / Product Developer. These are dormant behind the existing runtime/assignment gate. The existing Manager-wide Lead predicate was already present. No other requested resource policy is claimed as implemented. The broad workbook view grants would let these roles reach other existing unscoped resources if the role gate were relaxed; adding a Lead or Ticket predicate alone is not sufficient for safe activation.

This is a source-based inventory by workbook module, informed by the Phase 5 design and targeted inspection of current routes, schema paths, controllers and services. It identifies known dependencies and blockers, **not an exhaustive verification of every query, projection, action, nested schema or frontend consumer**. Remaining endpoint-by-endpoint review and implementation are required before activation. Runtime authorization remains the conjunction of authentication, role availability, exact registry action and resource policy; a scope predicate never grants an action. Hierarchy grants nothing.

No runtime or assignment availability changed: only the four established canonical roles and their legacy labels are supported. No account was assigned or migrated. No workbook, registry source or registry record was changed. No production or development database was contacted, and no seed, migration or backfill was run.

## Implemented predicates and coverage

- `resourceScopeService.js`: Sales Manager and Sales Executive Lead scope uses authenticated actor `_id` against `Lead.coordinator_id` (created server-side as the creator ID) OR `Lead.engineer_id` (the existing validated Engineer assignment). The latter is not a new Sales assignment workflow: existing assignment currently accepts active Engineer accounts only; a previously valid assignment may remain historical after a role change. Both branches require the stored field's BSON type to be a scalar `objectId`, preventing MongoDB's scalar-to-array equality from treating an array as ownership. Names, email and hierarchy are never used. Deleted Leads remain excluded unless the existing `includeDeleted` caller explicitly opts in. Unknown roles, invalid actor IDs and unavailable resource policies yield an empty predicate.
- Existing `leadAccessService.js` shares that predicate with Lead lists, deleted lists, company lookup, ID lookups for update, delete, notes, quotation and assignment, Lead-related helpers, aggregation helpers and Lead data in report preview/PDF/Excel. The creation and upload paths write `coordinator_id` from `req.user._id`; existing action and assignment gates remain in place. The separate report performance-directory query is intersected with the Sales actor's own ID; the current report only groups Coordinator and Engineer accounts, so a Sales actor normally has no performance-directory row. The separate Engineer directory endpoint has not been expanded to Sales. Deduplication and other unrelated create behavior were not changed.
- Ticket Support / Product Developer gets `Ticket.user == actor._id` with a scalar BSON ObjectId check. Existing create uses the authenticated `_id`; list, status update and count use this own-ticket predicate. No assignee field exists, so this does not provide an assigned-agent queue. Existing Admin/Super Admin and legacy ticket-count behavior is unchanged.
- Manager's existing company-wide Lead predicate is limited to Leads and conditional on the exact workbook action; this task does not extend it to any other resource. Existing Coordinator and Engineer predicates are unchanged. The new sales and ticket scopes do not activate any role; in production authentication currently rejects these roles before the controller is reached.
- Existing read-then-save Lead operations and report outputs have not been demonstrated safe against concurrent ownership changes or all indirect disclosures. Do not infer transaction-level assurance from the predicates or mocks.

The predicate does not exclude an otherwise valid independently assigned owner just because the other ownership field is missing or malformed. Each matching ownership branch must itself be a valid scalar ObjectId. A record with no valid matching branch is inaccessible.

## Status of the ten requested roles

| Canonical role | Status and activation blocker |
| --- | --- |
| `manager` | Existing company-wide Lead scope only; still gated. Broad workbook grants also reach unscoped finance, procurement, inventory, users and aggregates. Company-wide access beyond Leads was not approved. |
| `sales_manager` | Lead creator/assignment predicate and own-only report user query added; still gated. Unscoped finance, procurement, inventory, user, master and dashboard paths remain. No team relationship exists. |
| `sales_executive` | Same bounded Lead predicate; still gated for the same cross-module reasons. |
| `purchase_manager` | No new procurement scope; still gated. Creator/requester/related-record rules and maker-checker interaction must be implemented in transactional paths. No department-wide entitlement exists. |
| `purchase_executive` | Same procurement blockers; still gated. |
| `production_manager` | No new backend production workflow or resource scope; still gated. Existing Manufacturing screens remain frontend-local and inventory/master APIs require separate policy. |
| `inventory_store_manager` | Still gated. User schema has no trusted user-to-warehouse entitlement. Client warehouse filters do not establish authority. |
| `accounts_finance` | Still gated. Invoice, payment, subscription, bill, payable and supplier-payment record/field and linked-record scopes are unresolved. |
| `dispatch_logistics` | Still gated. No backend Delivery Tracking or Simulation resource was created; related persisted records are not comprehensively scoped. |
| `ticket_support_product_developer` | Own-ticket predicate added; still gated because other workbook-granted APIs are unscoped. There is no ticket-assignee relationship. |

## Workbook-module resource inventory

Abbreviations: **A** = route checks the exact listed module's workbook action (some operations require additional module/action checks); **unscoped** = no general row-ownership predicate was established on inspected persisted paths, not a claim about every endpoint. All rows are conditional on the existing runtime gate. ObjectId field presence alone is not authorization. Module names below are the 30 canonical workbook keys, in workbook order.

| Workbook module | Persistence, ObjectId relationships and paths | Action / current scope / readiness |
| --- | --- | --- |
| `dashboard` | Derived inventory, warehouse, Vendor, PR and PO summaries; `routes/dashboard*`, `routes/dashboard/erpDashboardRoutes.js`. | A plus source-module checks on inspected routes; aggregates in dashboard controllers include unscoped source records. Not ready. |
| `products` | `Product`, `RawMaterial`, `Component`; product-master/material routes. No verified creator/assignee entitlement. | A; master lists and objects are not generally scoped. Owner/projection policy required. |
| `product_categories` | `Category`, `SubCategory`, `Brand`, `Unit`, `HsnCode`; product-settings routes. No verified person owner. | A; unscoped shared master data. Shared-data policy required. |
| `customers` | No separate customer persistence established; `frontend/src/pages/Account.jsx` projects converted `Lead` records. | Lead-based backend access requires Lead permissions and scope; no standalone customer policy established. |
| `suppliers` | `Vendor`, `VendorMaterial`; related Vendor/material IDs; no verified owner/assignee. Vendor and vendor-material routes. | A; unscoped supplier master reads; legacy material-link writes blocked. Commercial-field policy required. |
| `leads` | `Lead.coordinator_id` and `engineer_id` ObjectIds; `createdBy` and `assignedTo` are display strings only. `routes/leads.js`. | A with conditional quotation/assignment checks; existing legacy + Manager Lead scopes and new dormant Sales predicate. Directory, concurrency and cross-module work remain. |
| `quotations` | Quotation fields on `Lead`; real send is Lead workflow; separate quotation route has nonfunctional send. | Lead send requires `leads:edit` plus `quotations:submit`; Lead writes with quotation fields require quotation action. Lead scope shared; disclosure and report dependencies remain. |
| `sales_orders` | No standalone persisted Sales Order verified; Delivery workflows use frontend-local state. | No backend row scope to enable; do not infer ownership from text order numbers. |
| `purchase_requests` | `PurchaseRequisition.requestedBy`, `submittedBy`, `approvedBy`; `RFQ.createdBy`, `sourceRequisition`; `/purchase-requisitions`, `/rfqs`. | A and workflow guards; list/detail/transition and linked conversion paths are not generally owner-scoped. Department text is not membership. |
| `purchase_orders` | `PurchaseOrder.createdBy`, `submittedBy`, `approvedBy`, `sourceRequisition`, source RFQ, Vendor and warehouse relationships. | A with maker-checker/status checks; list/detail and transitions lack complete own/related scope. RFQ allocation and transactional consistency must be preserved. |
| `goods_receipt_grn` | GRN `receivedBy`, `postedBy`, `reversedBy`, `purchaseOrder`, `warehouse`; `/grns`. | A; PO, warehouse and inventory side effects need scoped, transaction-consistent authorization. Not ready. |
| `inventory_stock` | `InventoryBalance.warehouse`; `InventoryTransaction.warehouse`, `performedBy`; stock movement/issue and inventory routes. | A; caller warehouse filters are not entitlement; existing list/aggregate/mutation paths need trusted warehouse scope. |
| `stock_transfer` | Existing inventory movements/transfers reference source and destination warehouses. | A for transfer create; both warehouses need trusted authorization and atomic validation. No trusted user-to-warehouse relation verified. |
| `stock_adjustment` | `InventoryAudit.auditedBy`, `warehouse`; inventory audit route. | A; warehouse entitlement and aggregate/read/mutation checks missing. |
| `warehouse_store` | `Warehouse`; no user-to-warehouse assignment in `User` verified. | A; warehouse master and warehouse reads are unscoped. Not ready. |
| `production` | Manufacturing frontend state; no backend Manufacturing model/workflow identified. | Frontend permission gates are not server data protection; no new backend workflow. |
| `production_planning` | Frontend-local Manufacturing state; no persisted production planning model identified. | No backend row scope implemented. |
| `work_orders` | Frontend-local Manufacturing state; no persisted work-order model identified. | No backend row scope implemented. |
| `bom_engineering` | Frontend-local Manufacturing BOM state; no persisted BOM model identified. | No backend row scope implemented. |
| `dispatch` | Delivery, Tracking and Simulation remain frontend-local; persisted related invoice/Lead resources are separate. | Frontend gates do not provide backend scope; no backend dispatch model or endpoint added. |
| `invoices` | `Invoice.createdBy`, subscription/payment relationships; `/invoices`. | A; inspected list/detail and mutation paths lack creator/related scope. Amounts and financial fields require separate review. |
| `customer_payments` | `Payment.createdBy`, `invoice`; `Subscription.createdBy`, invoice links; `SubscriptionPlan.createdBy`; `SubscriptionReminder.subscription`, `relatedInvoice`; `/payments`, `/subscriptions`. | A with additional invoice actions where applicable; unscoped reads and linked/worker/provider boundaries require careful implementation. Razorpay signature logic untouched. |
| `supplier_bills` | `PurchaseBill.createdBy`, `submittedBy`, `approvedBy`, `purchaseOrder`, GRN refs; `AccountsPayable.purchaseBill`, `supplier`; bill/payable routes. | A and maker-checker; bill, PO, GRN and payable authorization must agree transactionally. No new scope. |
| `supplier_payments` | `SupplierPayment.recordedBy`, `reversedBy`, supplier, allocation links to payable and bill. | A; unscoped list/detail and allocation/reversal paths need ownership and all-related-record checks. |
| `reports` | Derived Lead/User report preview, PDF and Excel in `reportController.js`. | Exact `reports` plus `leads` actions; Lead query uses shared scope before output, and Sales performance-user lookup is own-ID only. Other new-role report policies remain unresolved. |
| `ticket_support` | `Ticket.user` is creator ObjectId; no assignee. `/tickets`. | A for view/create/edit; own-ticket policy added for dormant support role, no unrestricted queue. |
| `audit_log` | `ActivityLog.userId`, optional `leadId` / `leadIds`; `/logs`. | A; existing Admin-wide and legacy related-Lead scopes. No new-role activity-log scope. |
| `user_management` | `User` accounts, role, account state and session version; `/users`. | A plus role-assignment and universal safeguards. No new-role user-record policy or role activation. |
| `role_permission_settings` | Registry/Role metadata; `/auth/permissions` snapshot and matrix. | Matrix requires exact `role_permission_settings:view`; role changes separately require `assign`. Not organizational reporting or inherited grants. |
| `system_settings` | No complete persisted system-settings resource/policy established in inspected code. | No new access implemented; do not infer system-wide authority. |

Separate reminders (`Reminder.userId`, optional Lead reference) are authenticated outside a dedicated workbook reminder module; current scoped legacy behavior must also be reviewed for every new role. Likewise inspect Socket.IO authorization and any direct/static file disclosures before enabling a role. The inventory does not establish that all indirect resources or frontend consumers have been exhaustively reviewed.

## Validation actually performed

From `backend`, explicitly selected non-database tests:

```text
node --test test/phase6ResourceScope.test.js test/resourceScopeService.test.js test/canonicalRoleCompatibility.test.js test/authorizationService.test.js test/coreBusinessAuthorization.test.js test/remainingModulesAuthorization.test.js test/makerChecker.test.js test/permissionEndpoints.test.js test/authSession.test.js test/userAdministration.test.js test/financeAuthorization.test.js test/errorSecurity.test.js test/rbacDirectHttp.test.js test/invoiceCalculations.test.js test/razorpayWebhook.test.js test/subscriptionService.test.js test/directoryReminderPolicy.test.js test/canonicalSocket.test.js test/rbacRegistry.test.js
```

**108 passed, 0 failed, 0 skipped.** These use mocks, in-memory fixtures or local HTTP/socket tests; they are not MongoDB-backed concurrency tests. New tests check predicate structure and a small fixture evaluator for creator/assignment, other users, missing/string/array ownership, forged filters, related-ID query and aggregate ordering; stubs capture Lead list/object/report and Ticket list/count/update queries. The fixture evaluator does not validate MongoDB semantics. The report tests inspect scoped Lead and User queries, not actual database projections.

From `frontend`, `node --test test/permissionModel.test.js test/permissionRendering.test.js test/sessionRecovery.test.js`: **24 passed, 0 failed, 0 skipped**; these are not authenticated browser tests. `git diff --check` on tracked changed backend files passed with a line-ending notice. Workbook read-only validation checked **14 roles × 30 modules × 8 actions = 3,360 decisions**, with SHA-256 `7922d804220ade8f22f0cd08fffe3d99961f48b887448650caeecf682afe62f3`; registry source version is `rbac-workbook-v1`. The live registry was not read.

Not run: full package test script because it includes migration integration tests; any DB-backed, replica-set or MongoDB predicate tests; browser journeys; production build (no frontend changes in this phase). No database-backed concurrency, rollback or real ownership behavior is asserted by this report.

## Remaining work before activation

1. Inventory every granted path, including shared masters, users, reports, dashboards, exports, related lookups, sockets, counts and request body/filter handling. Define safe projections and ownership/assignment relationships, and deny access when a policy is unavailable. Separately approve sensitive finance data and shared master/directory visibility.
2. Implement policies within each existing query and transactional service, including all related records and side effects, before pagination, counts and grouping. Recheck authorization atomically in state-changing workflows; preserve PR/PO/bill maker-checker, RFQ allocation, GRN/inventory idempotency, HMAC, sessions and Super Admin guards.
3. Establish and validate trusted team or warehouse membership only if required and separately approved. No role title, free-text department, client warehouse ID, email or name establishes an entitlement. Ticket assignment requires a trustworthy designed relationship, not an invented one.
4. Use a separately isolated, disposable MongoDB replica set to verify actual BSON malformed-field behavior, scope and ownership races, rollback and existing safeguards. Cover all granted roles/actions and cross-module chains; conduct authenticated browser tests using disposable identities.
5. Only after each role's **entire** granted surface is scoped and verified, consider updating backend availability and its backend-derived frontend options. Never modify the workbook to make a role pass. Owner review and deployment/rollback planning remain prerequisites.

No dependencies were installed and no commit or push was made. The requested consolidated Phase 6 outcome remains **OPEN**, not complete.
