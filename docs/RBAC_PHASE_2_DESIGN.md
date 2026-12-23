# RBAC Phase 2 — Architecture & Permission Mapping Design

**Status:** design only; no RBAC implementation is included.  
**Authoritative workbook:** `D:\crm\ERP_Roles_Permissions_Matrix.xlsx`  
**Date:** 2026-11-25

The authoritative application is `D:\crm`. Billing & Finance, Delivery & Dispatch, and Manufacturing are current owner-developed functionality. This design integrates with them and does not replace or import them from the former CRM.

## A. Executive Summary

The workbook was parsed directly: **14 roles × 30 modules × 8 actions = 3,360 explicit allow/deny decisions**. Every cell was interpreted and represented below. The current application has authentication and coarse role checks, but not centralized RBAC: its User schema has four role strings, route gates are generally `restrictTo(...roles)`, and the frontend repeats role checks in route and menu code.

The proposed target is a controlled role registry, an immutable/versioned workbook-derived permission registry, reusable backend policy helpers, and one frontend permission API. The backend makes all access decisions. Reporting hierarchy is stored separately and does not create permission inheritance. Existing service-level transaction/state safety is retained and augmented with maker-checker policy.

## B. Workbook Analysis and Validation

Verified worksheets: **ERP Permission Matrix**, **Permission Legend**, and **Role Hierarchy**.

| Validation | Result |
|---|---|
| Workbook roles | 14 / 14 |
| Workbook modules | 30 / 30 |
| Actions per permission cell | 8 / 8 |
| Explicit decisions represented | 3,360 / 3,360 |
| Uninterpretable cells | 0 |
| Permission values altered by this document | No |

Action identifiers are: `view`, `create`, `edit`, `delete`, `approve`, `submit`, `assign`, and `export`. The workbook explicitly requires that a creator/submitter must not automatically approve the same transaction; enforcement is a backend/API concern. HR/Employee modules are excluded by the workbook.

## C. Current Architecture Findings

The entries below are verified current behavior, not proposed architecture.

| Concern | Actual files | Finding |
|---|---|---|
| Role representation | `backend/models/User.js` | One role string limited to Super Admin, Admin, Coordinator and Engineer. No Role/Permission model. |
| Authentication | `backend/controllers/authController.js`, `backend/middleware/auth.js`, `backend/routes/auth.js` | JWT identifies a user; `protect` loads it; `restrictTo` compares role display strings. |
| User administration | `backend/routes/users.js`, `backend/controllers/userController.js` | Super Admin/Admin create or update a supplied role; no hierarchy assignment guard exists. |
| Broad route roles | `backend/routes/productMasterRoutes.js`, `productSettingRoutes.js`, `inventoryRoutes.js`, `purchaseRequisitionRoutes.js`, `purchaseOrderRoutes.js`, `grnRoutes.js`, `purchaseBillRoutes.js`, `supplierPaymentRoutes.js`, `reports.js` | Mostly Super Admin/Admin-only rather than module/action authorization. |
| Finance routes | `backend/routes/invoiceRoutes.js`, `paymentRoutes.js`, `subscriptionRoutes.js` | Authentication-only routes; exact finance permissions are not enforced. Razorpay webhook remains a signature-authenticated server boundary. |
| Existing resource policy | `backend/controllers/leadController.js`, `ticketController.js`, `logController.js`, `reminderController.js` | Lead/ticket/log/reminder ownership or role scoping exists, but is not centralized. |
| Transaction controls | `backend/services/grnService.js`, `purchaseBillService.js`, `supplierPaymentService.js`, `inventoryService.js` | State/audit/transaction protections exist. Creator/submitter self-approval is not consistently blocked. |
| Frontend authorization | `frontend/src/components/ProtectedRoute.jsx`, `components/Sidebar.jsx`, `App.jsx`, `redux/userSlice.jsx` | Hard-coded legacy role checks control UI/routes; they cannot secure direct API requests. |
| Delivery / Dispatch | `frontend/src/services/DummyTrackingProvider.js`, `frontend/src/pages/DeliveryAndDispatch/*.jsx` | Workflow data is in browser localStorage/custom events; no delivery backend persistence/API was located. |
| Manufacturing | `frontend/src/pages/Manufacturing/*.jsx` | Pages exist, but no Axios/fetch integration or matching backend persistence/API was located. |
| Existing audit | `backend/models/ActivityLog.js`, `backend/controllers/logController.js` | Operational activity logging exists; it is not a complete privileged-action/RBAC audit. |

## D. Target RBAC Architecture

### Core rules

1. Default deny: a request needs an active authenticated user, active canonical role, explicit permission, applicable scope and valid state transition.
2. Workbook fidelity: the mapping in Section F is lossless; no silent additional grants.
3. Hierarchy is not inheritance: it controls reporting/assignment boundaries only.
4. Backend is authoritative; frontend permission checks are user experience only.
5. Existing Razorpay verification, inventory transactions, GRN behavior, purchase-bill matching and supplier-payment controls stay intact.
6. New business logic uses canonical module/action IDs, never display-name role checks.

### Proposed data model

| Entity | Proposed fields / control |
|---|---|
| Role | `key`, displayName, active, parentRoleKey, registryVersion. Controlled records seeded from the 14 workbook roles. |
| Permission registry | version, workbook metadata/fingerprint, modules, actions and immutable published role grants. Initial values are release-managed from the workbook. |
| User | Canonical `roleId` or `roleKey`, temporary legacy role string, active/deleted state, authorization/session version. One primary role in this workbook design. |
| Authorization snapshot | Canonical role and registry version; optionally permission snapshot for the frontend. Server re-evaluates every request. |
| Privileged audit event | Actor, role, module/action, target, outcome, safe before/after summary, timestamp, correlation ID and registry version. |

Use stable role keys: `super_admin`, `admin`, `manager`, `sales_manager`, `sales_executive`, `purchase_manager`, `purchase_executive`, `production_manager`, `engineer`, `inventory_store_manager`, `accounts_finance`, `dispatch_logistics`, `ticket_support_product_developer`, `coordinator`.

Unknown/inactive roles, modules or actions always deny. Role and permission changes should use controlled draft/validation/publish history rather than arbitrary edits.

## E. Role and Permission Data Model

Compatibility aliases are limited to these current values:

| Legacy role string | Canonical key | Migration rule |
|---|---|---|
| Super Admin | super_admin | Backfill only after validation. |
| Admin | admin | Backfill only after validation. |
| Coordinator | coordinator | Backfill only after validation. |
| Engineer | engineer | Backfill only after validation. |

Do not infer any person’s new department role from existing data. New roles require owner-approved, user-by-user assignment.

## F. Complete Normalized Permission Mapping

### Module identifier mapping

| Workbook module | Canonical identifier | Current observation / implementation mapping |
|---|---|---|
| Dashboard | dashboard | Existing dashboard and ERP dashboard routes. |
| Products | products | Current product-master routes include products, raw materials and components. |
| Product Categories | product_categories | Product Settings also contains subcategories, brands, units and HSN codes; grouping needs approval. |
| Customers | customers | No dedicated current backend customer module located. |
| Suppliers | suppliers | Current persisted supplier concept is Vendor. |
| Leads | leads | Existing Lead model with ownership checks. |
| Quotations | quotations | Current actions are Lead-based; legacy quotation route is not authoritative. |
| Sales Orders | sales_orders | No dedicated current backend sales-order module located. |
| Purchase Requests | purchase_requests | Current Purchase Requisition routes/model. |
| Purchase Orders | purchase_orders | Current Purchase Order routes/model. |
| Goods Receipt / GRN | goods_receipt_grn | Current GRN routes/service. |
| Inventory / Stock | inventory_stock | Current canonical inventory routes/service. |
| Stock Transfer | stock_transfer | Current inventory transfer operation; separate permission module. |
| Stock Adjustment | stock_adjustment | Map after confirming whether current inventory audit is an adjustment workflow. |
| Warehouse / Store | warehouse_store | Current Warehouse routes/model. |
| Production | production | Existing frontend ProductionOrders page; no backend persistence located. |
| Production Planning | production_planning | Existing frontend-only page. |
| Work Orders | work_orders | Existing frontend-only page. |
| BOM / Engineering | bom_engineering | Existing frontend page; no backend persistence located. |
| Dispatch | dispatch | Existing Delivery & Dispatch browser-local workflow; no backend API located. |
| Invoices | invoices | Existing Invoice model/routes/controller. |
| Customer Payments | customer_payments | Existing Payment/Razorpay flow; subscription management is explicitly mapped here by owner decision. |
| Supplier Bills | supplier_bills | Existing PurchaseBill model/routes/service. |
| Supplier Payments | supplier_payments | Existing SupplierPayment model/routes/service. |
| Reports | reports | Existing preview/PDF/Excel endpoints. |
| Ticket / Support | ticket_support | Existing Ticket model/routes/controller. |
| Audit Log | audit_log | ActivityLog exists but is not a full RBAC security audit. |
| User Management | user_management | Existing User model/routes/controller. |
| Role & Permission Settings | role_permission_settings | Not implemented. |
| System Settings | system_settings | No dedicated current module located. |

### Encoding

Every matrix value is eight bits in this fixed action order: `view, create, edit, delete, approve, submit, assign, export`. `1` is workbook-granted; `0` is workbook-denied. Thus grants and denials are both explicit.

### Complete normalized JSON artifact

~~~json
{
  "schema": "rbac-workbook-compact-v1",
  "source": "ERP_Roles_Permissions_Matrix.xlsx / ERP Permission Matrix",
  "actionOrder": [
    "view",
    "create",
    "edit",
    "delete",
    "approve",
    "submit",
    "assign",
    "export"
  ],
  "encoding": "Every eight-character value is 1=granted and 0=denied in actionOrder.",
  "roles": {
    "super_admin": {
      "dashboard": "11111111",
      "products": "11111111",
      "product_categories": "11111111",
      "customers": "11111111",
      "suppliers": "11111111",
      "leads": "11111111",
      "quotations": "11111111",
      "sales_orders": "11111111",
      "purchase_requests": "11111111",
      "purchase_orders": "11111111",
      "goods_receipt_grn": "11111111",
      "inventory_stock": "11111111",
      "stock_transfer": "11111111",
      "stock_adjustment": "11111111",
      "warehouse_store": "11111111",
      "production": "11111111",
      "production_planning": "11111111",
      "work_orders": "11111111",
      "bom_engineering": "11111111",
      "dispatch": "11111111",
      "invoices": "11111111",
      "customer_payments": "11111111",
      "supplier_bills": "11111111",
      "supplier_payments": "11111111",
      "reports": "11111111",
      "ticket_support": "11111111",
      "audit_log": "11111111",
      "user_management": "11111111",
      "role_permission_settings": "11111111",
      "system_settings": "11111111"
    },
    "admin": {
      "dashboard": "11111111",
      "products": "11111111",
      "product_categories": "11111111",
      "customers": "11111111",
      "suppliers": "11111111",
      "leads": "11111111",
      "quotations": "11111111",
      "sales_orders": "11111111",
      "purchase_requests": "11111111",
      "purchase_orders": "11111111",
      "goods_receipt_grn": "11111111",
      "inventory_stock": "11111111",
      "stock_transfer": "11111111",
      "stock_adjustment": "11111111",
      "warehouse_store": "11111111",
      "production": "11111111",
      "production_planning": "11111111",
      "work_orders": "11111111",
      "bom_engineering": "11111111",
      "dispatch": "11111111",
      "invoices": "11111111",
      "customer_payments": "11111111",
      "supplier_bills": "11111111",
      "supplier_payments": "11111111",
      "reports": "11111111",
      "ticket_support": "11111111",
      "audit_log": "11111111",
      "user_management": "11111111",
      "role_permission_settings": "11111111",
      "system_settings": "11111111"
    },
    "manager": {
      "dashboard": "11101111",
      "products": "11101111",
      "product_categories": "11101111",
      "customers": "11101111",
      "suppliers": "11101111",
      "leads": "11101111",
      "quotations": "11101111",
      "sales_orders": "11101111",
      "purchase_requests": "11101111",
      "purchase_orders": "11101111",
      "goods_receipt_grn": "11101111",
      "inventory_stock": "11101111",
      "stock_transfer": "11101111",
      "stock_adjustment": "11101111",
      "warehouse_store": "11101111",
      "production": "11101111",
      "production_planning": "11101111",
      "work_orders": "11101111",
      "bom_engineering": "11101111",
      "dispatch": "11101111",
      "invoices": "11101111",
      "customer_payments": "11101111",
      "supplier_bills": "11101111",
      "supplier_payments": "11101111",
      "reports": "11101111",
      "ticket_support": "11101111",
      "audit_log": "11101111",
      "user_management": "11101111",
      "role_permission_settings": "11101111",
      "system_settings": "11101111"
    },
    "sales_manager": {
      "dashboard": "10000001",
      "products": "11100111",
      "product_categories": "11100111",
      "customers": "11101111",
      "suppliers": "10000001",
      "leads": "11101111",
      "quotations": "11101111",
      "sales_orders": "11101111",
      "purchase_requests": "10000001",
      "purchase_orders": "10000001",
      "goods_receipt_grn": "10000001",
      "inventory_stock": "10000001",
      "stock_transfer": "10000001",
      "stock_adjustment": "10000001",
      "warehouse_store": "10000001",
      "production": "10000001",
      "production_planning": "10000001",
      "work_orders": "10000001",
      "bom_engineering": "10000001",
      "dispatch": "11100111",
      "invoices": "11100111",
      "customer_payments": "10000001",
      "supplier_bills": "10000001",
      "supplier_payments": "10000001",
      "reports": "11101111",
      "ticket_support": "10000001",
      "audit_log": "10000001",
      "user_management": "10000001",
      "role_permission_settings": "10000001",
      "system_settings": "10000001"
    },
    "sales_executive": {
      "dashboard": "10000001",
      "products": "10000001",
      "product_categories": "10000001",
      "customers": "11100101",
      "suppliers": "10000001",
      "leads": "11100101",
      "quotations": "11100101",
      "sales_orders": "11100101",
      "purchase_requests": "10000001",
      "purchase_orders": "10000001",
      "goods_receipt_grn": "10000001",
      "inventory_stock": "10000001",
      "stock_transfer": "10000001",
      "stock_adjustment": "10000001",
      "warehouse_store": "10000001",
      "production": "10000001",
      "production_planning": "10000001",
      "work_orders": "10000001",
      "bom_engineering": "10000001",
      "dispatch": "10000001",
      "invoices": "10000001",
      "customer_payments": "10000001",
      "supplier_bills": "10000001",
      "supplier_payments": "10000001",
      "reports": "10000001",
      "ticket_support": "10000001",
      "audit_log": "10000001",
      "user_management": "10000001",
      "role_permission_settings": "10000001",
      "system_settings": "10000001"
    },
    "purchase_manager": {
      "dashboard": "10000001",
      "products": "11100111",
      "product_categories": "11100111",
      "customers": "10000001",
      "suppliers": "11101111",
      "leads": "10000001",
      "quotations": "10000001",
      "sales_orders": "10000001",
      "purchase_requests": "11101111",
      "purchase_orders": "11101111",
      "goods_receipt_grn": "11101111",
      "inventory_stock": "11100111",
      "stock_transfer": "10000001",
      "stock_adjustment": "10000001",
      "warehouse_store": "10000001",
      "production": "10000001",
      "production_planning": "10000001",
      "work_orders": "10000001",
      "bom_engineering": "10000001",
      "dispatch": "10000001",
      "invoices": "10000001",
      "customer_payments": "10000001",
      "supplier_bills": "10000001",
      "supplier_payments": "10000001",
      "reports": "11101111",
      "ticket_support": "10000001",
      "audit_log": "10000001",
      "user_management": "10000001",
      "role_permission_settings": "10000001",
      "system_settings": "10000001"
    },
    "purchase_executive": {
      "dashboard": "10000001",
      "products": "10000001",
      "product_categories": "10000001",
      "customers": "10000001",
      "suppliers": "11100101",
      "leads": "10000001",
      "quotations": "10000001",
      "sales_orders": "10000001",
      "purchase_requests": "11100101",
      "purchase_orders": "11100101",
      "goods_receipt_grn": "10000001",
      "inventory_stock": "10000001",
      "stock_transfer": "10000001",
      "stock_adjustment": "10000001",
      "warehouse_store": "10000001",
      "production": "10000001",
      "production_planning": "10000001",
      "work_orders": "10000001",
      "bom_engineering": "10000001",
      "dispatch": "10000001",
      "invoices": "10000001",
      "customer_payments": "10000001",
      "supplier_bills": "10000001",
      "supplier_payments": "10000001",
      "reports": "10000001",
      "ticket_support": "10000001",
      "audit_log": "10000001",
      "user_management": "10000001",
      "role_permission_settings": "10000001",
      "system_settings": "10000001"
    },
    "production_manager": {
      "dashboard": "10000001",
      "products": "11100111",
      "product_categories": "11100111",
      "customers": "10000001",
      "suppliers": "10000001",
      "leads": "10000001",
      "quotations": "10000001",
      "sales_orders": "10000001",
      "purchase_requests": "10000001",
      "purchase_orders": "10000001",
      "goods_receipt_grn": "10000001",
      "inventory_stock": "11100111",
      "stock_transfer": "11100111",
      "stock_adjustment": "10000001",
      "warehouse_store": "11100111",
      "production": "11101111",
      "production_planning": "11101111",
      "work_orders": "11101111",
      "bom_engineering": "11101111",
      "dispatch": "10000001",
      "invoices": "10000001",
      "customer_payments": "10000001",
      "supplier_bills": "10000001",
      "supplier_payments": "10000001",
      "reports": "11101111",
      "ticket_support": "10000001",
      "audit_log": "10000001",
      "user_management": "10000001",
      "role_permission_settings": "10000001",
      "system_settings": "10000001"
    },
    "engineer": {
      "dashboard": "10000001",
      "products": "10000001",
      "product_categories": "10000001",
      "customers": "10000001",
      "suppliers": "10000001",
      "leads": "10000001",
      "quotations": "10000001",
      "sales_orders": "10000001",
      "purchase_requests": "10000001",
      "purchase_orders": "10000001",
      "goods_receipt_grn": "10000001",
      "inventory_stock": "10000001",
      "stock_transfer": "10000001",
      "stock_adjustment": "10000001",
      "warehouse_store": "10000001",
      "production": "10100111",
      "production_planning": "10000001",
      "work_orders": "10100111",
      "bom_engineering": "10100111",
      "dispatch": "10000001",
      "invoices": "10000001",
      "customer_payments": "10000001",
      "supplier_bills": "10000001",
      "supplier_payments": "10000001",
      "reports": "10000001",
      "ticket_support": "10000001",
      "audit_log": "10000001",
      "user_management": "10000001",
      "role_permission_settings": "10000001",
      "system_settings": "10000001"
    },
    "inventory_store_manager": {
      "dashboard": "10000001",
      "products": "11101111",
      "product_categories": "11101111",
      "customers": "10000001",
      "suppliers": "10000001",
      "leads": "10000001",
      "quotations": "10000001",
      "sales_orders": "11100111",
      "purchase_requests": "10000001",
      "purchase_orders": "11100111",
      "goods_receipt_grn": "11101111",
      "inventory_stock": "11101111",
      "stock_transfer": "11101111",
      "stock_adjustment": "11101111",
      "warehouse_store": "11101111",
      "production": "10000001",
      "production_planning": "10000001",
      "work_orders": "10000001",
      "bom_engineering": "10000001",
      "dispatch": "11100111",
      "invoices": "10000001",
      "customer_payments": "10000001",
      "supplier_bills": "10000001",
      "supplier_payments": "10000001",
      "reports": "11101111",
      "ticket_support": "10000001",
      "audit_log": "10000001",
      "user_management": "10000001",
      "role_permission_settings": "10000001",
      "system_settings": "10000001"
    },
    "accounts_finance": {
      "dashboard": "10000001",
      "products": "10000001",
      "product_categories": "10000001",
      "customers": "10000001",
      "suppliers": "10000001",
      "leads": "10000001",
      "quotations": "10000001",
      "sales_orders": "10000001",
      "purchase_requests": "10000001",
      "purchase_orders": "10000001",
      "goods_receipt_grn": "10000001",
      "inventory_stock": "10000001",
      "stock_transfer": "10000001",
      "stock_adjustment": "10000001",
      "warehouse_store": "10000001",
      "production": "10000001",
      "production_planning": "10000001",
      "work_orders": "10000001",
      "bom_engineering": "10000001",
      "dispatch": "10000001",
      "invoices": "11101111",
      "customer_payments": "11101111",
      "supplier_bills": "11101111",
      "supplier_payments": "11101111",
      "reports": "11101111",
      "ticket_support": "10000001",
      "audit_log": "10000001",
      "user_management": "10000001",
      "role_permission_settings": "10000001",
      "system_settings": "10000001"
    },
    "dispatch_logistics": {
      "dashboard": "10000001",
      "products": "10000001",
      "product_categories": "10000001",
      "customers": "10000001",
      "suppliers": "10000001",
      "leads": "10000001",
      "quotations": "10000001",
      "sales_orders": "10000001",
      "purchase_requests": "10000001",
      "purchase_orders": "10000001",
      "goods_receipt_grn": "10000001",
      "inventory_stock": "10000001",
      "stock_transfer": "10000001",
      "stock_adjustment": "10000001",
      "warehouse_store": "10000001",
      "production": "10000001",
      "production_planning": "10000001",
      "work_orders": "10000001",
      "bom_engineering": "10000001",
      "dispatch": "11100111",
      "invoices": "10000001",
      "customer_payments": "10000001",
      "supplier_bills": "10000001",
      "supplier_payments": "10000001",
      "reports": "10000001",
      "ticket_support": "10000001",
      "audit_log": "10000001",
      "user_management": "10000001",
      "role_permission_settings": "10000001",
      "system_settings": "10000001"
    },
    "ticket_support_product_developer": {
      "dashboard": "10000001",
      "products": "10000001",
      "product_categories": "10000001",
      "customers": "10000001",
      "suppliers": "10000001",
      "leads": "10000001",
      "quotations": "10000001",
      "sales_orders": "10000001",
      "purchase_requests": "10000001",
      "purchase_orders": "10000001",
      "goods_receipt_grn": "10000001",
      "inventory_stock": "10000001",
      "stock_transfer": "10000001",
      "stock_adjustment": "10000001",
      "warehouse_store": "10000001",
      "production": "10000001",
      "production_planning": "10000001",
      "work_orders": "10000001",
      "bom_engineering": "10000001",
      "dispatch": "10000001",
      "invoices": "10000001",
      "customer_payments": "10000001",
      "supplier_bills": "10000001",
      "supplier_payments": "10000001",
      "reports": "10000001",
      "ticket_support": "11100111",
      "audit_log": "10000001",
      "user_management": "10000001",
      "role_permission_settings": "10000001",
      "system_settings": "10000001"
    },
    "coordinator": {
      "dashboard": "10000001",
      "products": "10000001",
      "product_categories": "10000001",
      "customers": "11100111",
      "suppliers": "11100111",
      "leads": "11100111",
      "quotations": "11100111",
      "sales_orders": "11100111",
      "purchase_requests": "11100111",
      "purchase_orders": "11100111",
      "goods_receipt_grn": "11100111",
      "inventory_stock": "11100111",
      "stock_transfer": "11100111",
      "stock_adjustment": "10000001",
      "warehouse_store": "11100111",
      "production": "11100111",
      "production_planning": "11100111",
      "work_orders": "11100111",
      "bom_engineering": "10000001",
      "dispatch": "11100111",
      "invoices": "11100111",
      "customer_payments": "10000001",
      "supplier_bills": "10000001",
      "supplier_payments": "10000001",
      "reports": "11100111",
      "ticket_support": "11100111",
      "audit_log": "10000001",
      "user_management": "10000001",
      "role_permission_settings": "10000001",
      "system_settings": "10000001"
    }
  }
}
~~~

### Readable role-by-module matrix

| Module | ID | super_admin | admin | manager | sales_manager | sales_executive | purchase_manager | purchase_executive | production_manager | engineer | inventory_store_manager | accounts_finance | dispatch_logistics | ticket_support_product_developer | coordinator |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Dashboard | dashboard | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 |
| Products | products | 11111111 | 11111111 | 11101111 | 11100111 | 10000001 | 11100111 | 10000001 | 11100111 | 10000001 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 |
| Product Categories | product_categories | 11111111 | 11111111 | 11101111 | 11100111 | 10000001 | 11100111 | 10000001 | 11100111 | 10000001 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 |
| Customers | customers | 11111111 | 11111111 | 11101111 | 11101111 | 11100101 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 |
| Suppliers | suppliers | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 11101111 | 11100101 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 |
| Leads | leads | 11111111 | 11111111 | 11101111 | 11101111 | 11100101 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 |
| Quotations | quotations | 11111111 | 11111111 | 11101111 | 11101111 | 11100101 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 |
| Sales Orders | sales_orders | 11111111 | 11111111 | 11101111 | 11101111 | 11100101 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 | 10000001 | 10000001 | 10000001 | 11100111 |
| Purchase Requests | purchase_requests | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 11101111 | 11100101 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 |
| Purchase Orders | purchase_orders | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 11101111 | 11100101 | 10000001 | 10000001 | 11100111 | 10000001 | 10000001 | 10000001 | 11100111 |
| Goods Receipt / GRN | goods_receipt_grn | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 11101111 | 10000001 | 10000001 | 10000001 | 11101111 | 10000001 | 10000001 | 10000001 | 11100111 |
| Inventory / Stock | inventory_stock | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 11100111 | 10000001 | 11100111 | 10000001 | 11101111 | 10000001 | 10000001 | 10000001 | 11100111 |
| Stock Transfer | stock_transfer | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 | 10000001 | 11101111 | 10000001 | 10000001 | 10000001 | 11100111 |
| Stock Adjustment | stock_adjustment | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 |
| Warehouse / Store | warehouse_store | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 | 10000001 | 11101111 | 10000001 | 10000001 | 10000001 | 11100111 |
| Production | production | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 11101111 | 10100111 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 |
| Production Planning | production_planning | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 |
| Work Orders | work_orders | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 11101111 | 10100111 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 |
| BOM / Engineering | bom_engineering | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 11101111 | 10100111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 |
| Dispatch | dispatch | 11111111 | 11111111 | 11101111 | 11100111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 | 10000001 | 11100111 | 10000001 | 11100111 |
| Invoices | invoices | 11111111 | 11111111 | 11101111 | 11100111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11101111 | 10000001 | 10000001 | 11100111 |
| Customer Payments | customer_payments | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11101111 | 10000001 | 10000001 | 10000001 |
| Supplier Bills | supplier_bills | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11101111 | 10000001 | 10000001 | 10000001 |
| Supplier Payments | supplier_payments | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11101111 | 10000001 | 10000001 | 10000001 |
| Reports | reports | 11111111 | 11111111 | 11101111 | 11101111 | 10000001 | 11101111 | 10000001 | 11101111 | 10000001 | 11101111 | 11101111 | 10000001 | 10000001 | 11100111 |
| Ticket / Support | ticket_support | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 11100111 | 11100111 |
| Audit Log | audit_log | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 |
| User Management | user_management | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 |
| Role & Permission Settings | role_permission_settings | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 |
| System Settings | system_settings | 11111111 | 11111111 | 11101111 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 | 10000001 |

### Mapping ambiguities and implementation prerequisites

No workbook cell is ambiguous. Subscription management is resolved as part of `customer_payments`; it does not create a new workbook module or alter any Customer Payments permission cell. The remaining implementation prerequisites are mapping reject/post/reverse/reconcile lifecycle operations to the eight actions plus state policies; grouping Product Settings resources; future Customer/Sales Order persistence; department/warehouse/amount scopes; and the future persisted Delivery & Dispatch and Manufacturing command models.

## G. Role Hierarchy Design

Store the exact workbook parent relationships:

~~~text
super_admin
└── admin
    ├── manager
    ├── sales_manager
    │   └── sales_executive
    ├── purchase_manager
    │   └── purchase_executive
    ├── production_manager
    │   └── engineer
    ├── inventory_store_manager
    ├── accounts_finance
    ├── dispatch_logistics
    ├── ticket_support_product_developer
    └── coordinator
~~~

Do not use this graph to inherit permissions. It is an organizational/reporting structure only. **Owner decision:** Admin receives every permission granted to Admin by the workbook, with no additional Admin-specific target-boundary rule that narrows the matrix. This includes the workbook's User Management and Role & Permission Settings grants. Universal data-integrity safeguards—valid role keys, active records, auditability, concurrency control, and preventing removal of the last active Super Admin—apply to every actor and do not modify any role's permission grant.

### Distinct authorization concepts

| Concept | Purpose | Must not be confused with |
|---|---|---|
| Permission grant | The exact workbook decision for `role + module + action`. It answers whether an action is eligible. | Organizational seniority, record ownership, or document state. |
| Organizational hierarchy | Reporting/organizational relationship recorded exactly from the workbook. It has **no permission inheritance**. | A grant of any module/action. |
| Resource-level access | Which eligible records may be read or changed after a permission grant. **Owner decision:** Manager scope is company-wide. Other record, department, warehouse and customer scopes remain implementation prerequisites. | A changed permission matrix. |
| Maker-checker rule | A workflow/state rule that prevents a creator or submitter from approving the same transaction. It applies after permission and resource checks. | A role denial or a substitute for the `approve` permission. |

Admin's matrix grant is therefore not silently reduced by hierarchy or an Admin-only policy. A request still has to satisfy universal authentication, input/state integrity, resource existence, transaction/idempotency and maker-checker rules where applicable.

## H. Backend Authorization Design

Separate authentication from authorization:

- `requireAuth()` validates token/session and loads an existing non-deleted active user.
- `loadAuthorizationContext()` resolves canonical role and registry version.
- `authorize(moduleKey, actionKey)` performs exact default-deny matrix lookup.
- `requireResourceAccess(policy)` applies ownership/assignment/department/warehouse scope.
- `requireNotActor(recordFields)` enforces maker-checker.
- `validateRoleAssignment(targetRoleKey)` validates canonical active roles and universal integrity invariants without changing workbook grants.

Illustrative intended use:

~~~text
POST /api/purchase-orders/:id/approve
  requireAuth()
  authorize("purchase_orders", "approve")
  requireResourceAccess("purchaseOrder.scope")
  purchaseOrderService.approve({ actorId, orderId, requestId })
~~~

The service repeats sensitive actor/state checks; controller middleware alone is insufficient. Lead-style ownership must move to reusable stable-ID policies rather than user display names. Finance and reporting routes need exact policy checks, while Razorpay webhook processing stays provider-signature based, idempotent and audited.

## I. Frontend Authorization Design

Provide `hasPermission(module, action)`, `usePermission()`, PermissionGate and PermissionRoute using a fresh authenticated server authorization snapshot.

- `ProtectedRoute.jsx` becomes permission-based; routes require `view`.
- `Sidebar.jsx` uses module `view`, not role-name menus.
- Buttons/forms use create/edit/delete/submit/approve/assign/export gates.
- Hidden versus disabled actions are a UX decision; neither replaces backend authorization.
- On 401, clear session; on 403, refresh authorization version once and show access denied.
- Remove direct role comparisons incrementally from `App.jsx`, `Sidebar.jsx` and pages.

Delivery/Dispatch and Manufacturing may gain navigation/action gates now, but cannot have real server authorization, auditability or maker-checker protection until commands/data move from browser state to persisted backend APIs.

## J. Separation of Duties

| Workflow | Required backend policy |
|---|---|
| PR and PO | Creator/submitter cannot approve the same record. |
| GRN | Receiver/draft actor cannot post; reversal requires approve permission, reason and a distinct actor. |
| Purchase Bill | submittedBy and approvedBy must differ; exception approval needs another permitted actor and audit reason. |
| Supplier Payment | recorder cannot approve/release; reverse requires a distinct approved actor, reason and idempotent state change. |
| Stock Adjustment | initiator cannot approve; stock changes occur atomically after approval. |
| User/role administration | Apply exact workbook User Management and Role & Permission Settings permissions. Validate role identities, retain an active Super Admin, audit changes and use concurrency protection; do not add an Admin-specific permission denial. |
| Customer payment | browser never controls paid status; Razorpay verification/webhook remains the payment authority. |

Use transactions where the current service does, an expected-state predicate, actor inequality, correlation/idempotency keys and immutable audit events to safely handle concurrency and retries.

## K. Existing User Compatibility and Migration Strategy

1. Run a dry-run inventory of current role values and account state.
2. Seed/validate the 14 role records and first immutable registry version.
3. Add canonical role reference alongside legacy role string; backfill only the four exact aliases in Section E.
4. Leave legacy reads temporarily while both values validate; new policy resolves canonical roles only.
5. Add authorization/session version; invalidate or refresh sessions after role/role-status/registry changes.
6. Default-deny missing, invalid or contradictory mappings and route them for owner remediation—never guess a new role.
7. Use non-production shadow comparison before each route migration; retain legacy gates temporarily only as an additional restriction.
8. Roll back registry/policy version, never delete assignment/audit history.

## L. Audit Logging

Extend the existing ActivityLog pattern with privileged/security events for role assignments, registry publication/rollback, denied sensitive access, submit/approve/reject/post/reverse, payment state changes, sensitive exports and maker-checker conflicts. Store actor ID, canonical role, module/action, target, request ID, timestamp, outcome, safe reason/before-after summary and registry version. Do not log tokens, passwords, payment secrets or sensitive payloads.

## M. Module-by-Module Implementation Roadmap

1. Harden authentication/session context and introduce canonical role/registry validation.
2. Implement user/role administration, canonical role validation and audit records without narrowing the workbook's Admin grants.
3. Implement policy middleware/helpers and parameterized matrix tests.
4. Integrate finance: invoices, payments, subscription management under `customer_payments`, supplier bills, supplier payments and reports—without weakening Razorpay or transaction logic.
5. Integrate PR/RFQ/PO/GRN and maker-checker service rules.
6. Integrate product, warehouse, inventory, transfer and adjustment policies.
7. Integrate sales/support plus existing ownership policy.
8. Secure audit/export behavior.
9. Add Manufacturing backend persistence/APIs before enforcing production/work-order/BOM policies.
10. Migrate Delivery/Dispatch state commands from localStorage to backend APIs before enforcing dispatch policies.
11. Integrate frontend provider/routes/sidebar/actions and remove legacy hard-coded checks.

## N. Testing Strategy

Generate parameterized tests from this matrix for all **3,360** decisions. Test missing/expired/invalid/inactive auth, unknown permission keys, direct API access, role escalation, ownership/scope, creator/submitter self-approval, duplicate/concurrent transitions, report exports, finance/Razorpay webhook idempotency and regression of existing transaction rules. Include frontend route/menu/action tests, but treat them as secondary to backend assertions.

## O. Risks, Assumptions and Unresolved Decisions

### Recorded owner decisions — resolved

| Decision | Final Phase 2 design record | Effect on workbook mapping |
|---|---|---|
| Admin privilege boundary | Admin receives all permissions exactly as granted in every workbook cell. No Admin-specific authorization boundary may reduce those grants. | None; all Admin cells remain unchanged. |
| Export access | Retain every workbook-defined Export grant. | None; all `export` bits remain unchanged. |
| Manager scope | Company-wide. A Manager with a workbook grant may access company-wide records within that module/action, subject to universal state/integrity and maker-checker rules. | None; scope is not a matrix action grant. |
| Subscription mapping | Subscription management maps to `customer_payments`. | None; it reuses the existing Customer Payments module and its existing cells. |

### Remaining implementation prerequisites

These are technical mapping decisions, not requests to change the approved workbook: lifecycle mapping for reject/post/reverse/reconcile; Product Settings grouping; Customer/Sales Order persistence and scope; department/warehouse/customer/amount-threshold policies; the exact service command catalogue; audit retention; and the backend-persistence plans for Manufacturing and Delivery & Dispatch.

### Risks and constraints

Highest risks remain weakening existing Razorpay, payment, procurement, inventory or transaction safeguards during retrofitting; stale session authority; direct API bypass of frontend controls; and treating local browser state as secured workflow data. The approved Admin boundary increases the importance of immutable audit records, universal integrity validation, session refresh and exact matrix regression tests; it must not be counteracted by a hidden Admin-only policy.

## P. Phase 2 Finalization Record and Phase 3 Readiness Plan

### Finalization record

The owner decisions in Section O are incorporated. The 14 roles, 30 modules, eight actions and all 3,360 workbook decisions remain unchanged. Permission grants, hierarchy, resource scope and maker-checker policy are deliberately separate as described in Section G. No implementation is claimed or authorized by this document.

### Phase 3 workstreams

1. **Authentication and session hardening:** validate active/non-deleted users and canonical authorization context; add authorization/session-version refresh without exposing secrets or weakening existing login/reset behavior.
2. **Role and permission registry:** introduce controlled canonical role identities, the versioned workbook registry and registry validation; retain the exact matrix and hierarchy without permission inheritance.
3. **Centralized backend authorization:** add reusable authentication, `authorize(module, action)`, resource-scope and maker-checker service policies; default deny unknown/inactive inputs.
4. **Finance and subscription integration:** protect invoices, customer payments, payment operations and subscription management under `customer_payments`, while preserving Razorpay signature, webhook, reconciliation and idempotency protections.
5. **Procurement and inventory integration:** protect PR/RFQ/PO/GRN, bills, supplier payments, product/warehouse/inventory/transfer/adjustment operations; enforce maker-checker without weakening current transactional services.
6. **CRM and support integration:** migrate leads, quotations, tickets, reminders, logs and reports to canonical permissions while retaining existing ownership behavior; Manager scope is company-wide.
7. **Audit and export controls:** add privileged-action/denial/export audit events and retain every workbook Export grant.
8. **Manufacturing persistence readiness:** define and approve backend models, APIs, state transitions and audit records before treating Manufacturing permissions as server-enforced.
9. **Delivery & Dispatch persistence readiness:** move authoritative dispatch/shipment/challan/confirmation commands from localStorage to persisted backend APIs before treating Dispatch permissions as server-enforced.
10. **Frontend integration and regression testing:** replace hard-coded role UI checks with permission context, route/menu/action gates; run direct-API, matrix, workflow, regression and stale-session tests.

### Phase 3 acceptance criteria

- A parser-based test compares the published registry with the workbook and proves 14 roles, 30 modules, eight actions and 3,360 unchanged decisions.
- Admin and Export decisions exactly match the workbook; no hidden Admin-specific denial is added.
- Manager company-wide scope is explicitly covered by resource-policy tests without adding permissions beyond the workbook.
- Subscription routes/actions are catalogued under `customer_payments`; no unapproved module is added.
- Unauthorized direct API requests fail even when frontend controls are bypassed.
- Creator/submitter self-approval is rejected atomically for applicable workflows.
- Existing Razorpay, payment, procurement, inventory, GRN, purchase-bill and supplier-payment protections pass regression tests.
- Manufacturing and Delivery & Dispatch are not labelled server-authorized until their persistence/API prerequisites are delivered and tested.

### Migration safeguards and rollback strategy

1. Dry-run current users and legacy role strings; backfill only the four approved legacy aliases and never infer new role assignments.
2. Publish the registry as a versioned artifact, validate it before activation and record every role/permission publication event.
3. Roll out backend policy one module at a time in a non-production/shadow comparison stage, preserving existing business-state checks as additional safeguards.
4. Refresh or invalidate authorization sessions when a role, role status or registry version changes; do not trust a stale browser snapshot.
5. Use a reversible feature/version switch to restore the prior approved registry and policy configuration if a rollout fails. Retain audit history and assignment history; do not delete users or rewrite financial/procurement records as rollback.
6. Gate each subsequent module rollout on direct-API authorization, workflow/concurrency and business-regression results. These are future acceptance activities, not completed tests.

### Phase 3 implementation prerequisites checklist

- [ ] Owner reviews this finalized Phase 2 record and approves Phase 3 implementation.
- [ ] Remaining technical mapping prerequisites in Section O are resolved for the next module being implemented.
- [ ] Existing-user dry-run, session strategy and rollback playbook are approved.
- [ ] Registry publication/audit design and route-to-module/action catalogue are reviewed.
- [ ] Maker-checker rules are approved per affected workflow.
- [ ] Manufacturing and Delivery & Dispatch persistence milestones are separately approved before backend enforcement.
- [ ] Matrix, direct-API, workflow, export and regression test fixtures are ready.

## Phase 2 Completion Statement

This finalized document distinguishes verified code behavior, immutable workbook requirements, owner decisions and proposed Phase 3 architecture. No application source, dependency, package, database record, user account/role assignment, workbook content, former CRM file, migration, seeder, branch, commit or push was modified. Only this permitted Phase 2 design document was updated.

