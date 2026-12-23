# RBAC Phase 3.3.6: backend readiness inventory

Scope: the current `D:\crm` workspace. This is an inventory of existing implementations, not a claim that browser-only data is secured. The approved workbook and `rbac-workbook-v1` remain authoritative.

Classifications: **Already secured** means the existing backend operations were protected in prior work; **Ready** means an existing backend API was protected in this phase; **Partially ready** means only the stated subset has persistent APIs; **Frontend-only** means no corresponding durable backend workflow/API was found; **Not implemented** means no independent backend implementation was found.

| Canonical module | Persistence and HTTP API | Classification and authorization status |
|---|---|---|
| `dashboard` | Dashboard controllers read inventory, product, warehouse, vendor and procurement models. | Ready: `dashboard:view` and relevant source-module `view` grants now protect the existing dashboard endpoints. |
| `products` | Product, RawMaterial and Component models and APIs. | Already secured: existing product APIs use `products` grants. |
| `product_categories` | Category, SubCategory, Brand, Unit and HSN models and APIs. | Already secured: existing Product Settings APIs use `product_categories` grants. |
| `customers` | Customer details occur on other records; no independent customer master model/API located. | Not implemented: no customer-master API to secure. |
| `suppliers` | Vendor model and APIs; legacy vendor-material routes also exist. | Already secured: existing supplier operations use `suppliers` grants. |
| `leads` | Lead model and APIs. | Already secured: lead APIs use `leads` grants and existing resource scope. |
| `quotations` | Quotation fields and sending exist on Lead; standalone quotation route is a placeholder. | Partially ready: existing Lead quotation operations have grants; no independent quotation lifecycle. |
| `sales_orders` | Order references occur on invoices; no independent Sales Order model/API located. | Not implemented: no Sales Order backend workflow to secure. |
| `purchase_requests` | PurchaseRequisition and RFQ models and APIs. | Already secured: existing operations use `purchase_requests` grants and existing workflow checks. |
| `purchase_orders` | PurchaseOrder model, direct and RFQ-conversion APIs. | Already secured: existing operations use `purchase_orders` grants and existing maker-checker checks. |
| `goods_receipt_grn` | GRN model, posting/reversal services and APIs. | Already secured: existing GRN APIs use `goods_receipt_grn` grants; preserve current transaction behavior. |
| `inventory_stock` | InventoryBalance and InventoryTransaction models/services/APIs. | Already secured: existing stock APIs use `inventory_stock` grants. |
| `stock_transfer` | InventoryTransaction records and transfer service/API. | Already secured: existing transfer operation uses `stock_transfer:create`. |
| `stock_adjustment` | InventoryAudit/InventoryTransaction records and inventory audit API. | Already secured: existing audit operations use `stock_adjustment` grants. |
| `warehouse_store` | Warehouse model and APIs. | Already secured: existing warehouse APIs use `warehouse_store` grants. |
| `production` | Manufacturing pages use React state; no production model/service/API located. | Frontend-only: production orders, assembly, finished goods, material issue, costing and quality UI are not server-authorized. |
| `production_planning` | ProductionPlanning page uses React state; no planning model/API located. | Frontend-only: no server authorization is possible yet. |
| `work_orders` | WorkOrders page uses React state; no work-order model/API located. | Frontend-only: no server authorization is possible yet. |
| `bom_engineering` | BOM page uses React state; no BOM model/API located. | Frontend-only: no server authorization is possible yet. |
| `dispatch` | Dispatch orders, packing lists, allocations, shipment tracking, challans and confirmations use localStorage/DummyTrackingProvider; transporter master uses React state. No dispatch backend API/model located. | Frontend-only: no server-side authorization or shared durable workflow exists. The Lead delivery update endpoint is deprecated (410), not a Dispatch API. |
| `invoices` | Invoice model and APIs. | Already secured: existing invoice operations use `invoices` grants. |
| `customer_payments` | Payment, subscription and reminder models, Razorpay and subscription APIs. | Already secured: existing user-facing operations use `customer_payments` grants; Razorpay webhook retains provider signature authentication. |
| `supplier_bills` | PurchaseBill/AccountsPayable models and APIs. | Already secured: existing bill and payable operations use `supplier_bills` grants. |
| `supplier_payments` | SupplierPayment model/service/API. | Already secured: existing operations use `supplier_payments` grants. |
| `reports` | Report controller reads Lead and User models and produces preview/PDF/Excel over HTTP. | Ready: report and source-lead grants now protect preview and exports; Lead visibility scope is retained. |
| `ticket_support` | Ticket model/controller/API. | Ready: create/view/edit grants now protect existing APIs; existing ticket visibility scope applies to edits. |
| `audit_log` | ActivityLog model and log read/read-receipt APIs; this is not a complete security audit system. | Partially ready: `audit_log:view` protects reads and `audit_log:edit` protects read-receipt updates; comprehensive immutable security-event auditing remains absent. |
| `user_management` | User model and admin APIs; self-profile/session endpoints also exist. | Already secured: admin operations have centralized grants; self-service endpoints remain authenticated rather than user-administration actions. Existing target safeguards remain. |
| `role_permission_settings` | Role/PermissionRegistry models and role-assignment authorization during user administration. | Partially ready: role assignment uses the existing `assign` check; no standalone role/registry CRUD or publication HTTP API exists. |
| `system_settings` | No independent system-settings model/API located. Product Settings are mapped to `product_categories` or `warehouse_store`. | Not implemented: no system-settings API to secure. |

## Newly protected routes

All routes below authenticate before the listed canonical grants. Multiple grants are required where data is combined.

Before this phase, ticket creation/reads and activity-log operations required authentication only; ticket status updates and report/ERP dashboard routes additionally used hard-coded Admin/Super Admin role checks. The inventory dashboard routes already required `inventory_stock:view`. These prior gates are replaced or augmented by the mappings below, not by hierarchy inheritance.

| Method and route | Required permissions |
|---|---|
| `POST /api/tickets` | `ticket_support:create` |
| `GET /api/tickets`, `GET /api/tickets/count` | `ticket_support:view` |
| `PUT /api/tickets/:id` | `ticket_support:edit`; existing ticket visibility limits target records |
| `GET /api/logs` | `audit_log:view` |
| `PUT /api/logs/mark-all-read` | `audit_log:edit`; only existing visible records are marked |
| `POST /api/reports/preview` | `reports:view` and `leads:view` |
| `POST /api/reports/download/pdf`, `POST /api/reports/download/excel` | `reports:export` and `leads:export` |
| `GET /api/dashboard/{summary,recent-transactions,stock-overview,top-materials,monthly-report,low-stock-list}` | existing `inventory_stock:view` plus `dashboard:view` |
| `GET /api/dashboard/inventory` | `inventory_stock:view`, `dashboard:view`, `products:view`, `warehouse_store:view`, `goods_receipt_grn:view`, `purchase_orders:view` |
| `GET /api/erp-dashboard/summary` | `dashboard:view`, `products:view`, `inventory_stock:view`, `suppliers:view`, `warehouse_store:view`, `purchase_orders:view` |
| `GET /api/erp-dashboard/purchase-summary` | `dashboard:view`, `purchase_requests:view`, `purchase_orders:view` |
| `GET /api/erp-dashboard/warehouse-summary` | `dashboard:view`, `inventory_stock:view`, `warehouse_store:view` |
| `GET /api/erp-dashboard/top-vendors` | `dashboard:view`, `suppliers:view`, `purchase_orders:view` |

Report preview and exports read Lead records, so `Lead` scope is applied before additional user/search filters. Ticket edits use the same existing visibility predicate as ticket lists. Existing Admin/Super Admin record visibility in those predicates is resource scope, not a substitute for a registry grant.

## Unresolved mappings and deployment prerequisites

- `/api/remainders` and `/api/remainders/addReminder` are persisted and authenticated, but reminders may be standalone or linked to a lead, and the workbook has no reminder module. Their canonical mapping is ambiguous. They retain their existing authentication-only behavior; owner-approved mapping is needed before claiming centralized RBAC.
- Browser-local Dispatch data and React-state Manufacturing data can be modified outside a server. Backend persistence, APIs, lifecycle validation and authorization are required before those workflows are server-secured; no such architecture was introduced here.
- Existing frontend navigation still uses legacy role checks in places and does not consume a general permission snapshot. It may hide actions that the workbook allows or show actions rejected by the API. No UI-only check is a security boundary.
- Current User roles are limited to the four legacy aliases in the registry. Manager and other canonical roles require separately approved user-role migration; this phase assigns no roles.
- Prior workflow limitations remain, including fail-closed cancellation of RFQ-generated POs until allocation release is designed, and pending historical PRs without persisted submitters. This phase does not alter those safeguards.
- The user-management self-service routes, authentication endpoints, provider-signed Razorpay webhook, and already secured business routes retain their established contracts. Reports currently cover lead performance, not finance, manufacturing or dispatch exports.
