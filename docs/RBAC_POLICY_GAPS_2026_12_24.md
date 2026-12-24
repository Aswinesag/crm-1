# RBAC policy-gap investigation — 24 December 2026

**Overall: PARTIAL / OPEN.** This is a continuation of the 23 December cross-module audit. Only decisions explicitly recorded as owner-approved below are approved; other alternatives remain proposals.

## Implemented fixes

1. Product create, edit, deactivate and status responses include full product records; previously direct callers could receive them after `products:view` was revoked, and deactivate/status did not require the `product_categories:view` or category source scope used by product reads. For `POST /api/{products,raw-materials,components}`, `PUT`/`DELETE /api/{products,raw-materials,components}/:id`, and `PATCH .../:id/status`, the existing action grant is now combined with effective `products:view`, `product_categories:view`, and company scopes for `product_master` and `product_categories`. Baseline workbook decisions are unchanged; the checks matter when overrides remove a view grant. Existing valid category/unit/subcategory/brand/HSN validation remains in the controller.
2. Product-setting create/update responses include setting data, while deletion can expose category/child existence through its outcome. `POST /api/product-settings/{categories,subcategories,brands,units,hsn-codes}` and `PUT`/`DELETE .../:id` now require `product_categories:view` independently of create/edit/delete and the existing company scope. Existing category reference validation is preserved.
3. Direct `POST /api/purchase-orders` previously reset header-level RFQ/PR links, but accepted caller-supplied **line-level** source PR/RFQ/quotation IDs and nonzero `receivedQuantity`. Direct creation now rejects these fields and client-selected line `_id` rather than recording unverified lineage or receipt state. Prototype-key item types and malformed item/vendor/warehouse IDs fail before a write. The RFQ-to-PO path, which builds and validates its own parent/line references, is unchanged. Existing valid direct orders still begin as Draft; direct API clients that previously sent non-null line lineage or nonzero received quantity must use the appropriate existing workflow instead.
4. The product-master route now requires category and product view in the frontend for established as well as personal profiles. Product master and setting action handlers recheck view/action permissions and existing company scope. This is presentation consistency, not an authorization boundary.
5. RFQ creation now transactionally write-guards and rechecks each selected non-blocked vendor, in stable order, after its preliminary check. RFQ-to-PO conversion likewise transactionally write-guards and rechecks its selected warehouse. A concurrent deletion/block that commits before the guard cannot leave a newly created document with that invalid reference; transaction retry and rollback preserve PR/RFQ allocations. Existing idempotent replay paths are preserved. These guards do not prevent deletion after a conversion has already committed; general long-term reference deletion policy remains open.
6. Requisition line validation now accepts only a known canonical item-type key and scalar ObjectId, rather than inherited JavaScript prototype keys or coercible malformed IDs. RFQ conversion applies the same check to persisted PR lines before looking up their referenced items.

## Workbook and Calendar/reminder mapping

The workbook's `ERP Permission Matrix`, `Permission Legend`, and `Role Hierarchy` sheets were inspected. The approved registry contains 14 roles, 30 modules and eight actions; there is **no Calendar, Reminder, Task or Notification module or action**. `Leads` is a relevant source only for reminders that actually reference a Lead; it does not establish authority to create or view a general unlinked reminder. `customer_payments` is mapped to **subscription** management, not ordinary Calendar reminders. `/calendar` is currently classified as `self` in frontend navigation, not as a workbook permission.

`GET /api/remainders` and `POST /api/remainders/addReminder` authenticate via `protect`, require an allowed existing reminder resource policy and, for linked Leads, independently resolve `leads:view` and use persisted scoped Lead IDs. Admin/Super Admin retain their existing company-wide reminder policy; Coordinator/Engineer have their existing own-user policy; newly enabled personal roles are fenced off. A missing or malformed ownership/link is not treated as a trusted assignment. **There is no independent reminder action permission for currently allowed actors.** Thus this is not a complete fail-closed action mapping: unlinked reminders remain available to established authorized-by-scope actors. The task explicitly asks to retain the current safe policy when the workbook mapping is absent; no unrelated module was substituted and no new permission was invented.

The reminder model stores `userId` and optional `leadId`; the user is the creator/owner, not a shared recipient assignment. The POST performs email delivery after its scope and optional Lead checks; no second ordinary-reminder delivery route was found. Internal recipient IDs are resolved through `User` with explicit scalar Boolean `userDeleted:false` and `isWork:true`, irrespective of Engineer role; historical reminders are not rewritten. External `customerEmails` and scoped Lead email remain accepted as before, so external addresses can coincide with an inactive user's email. Recipient eligibility is checked before, but not serialized with, external delivery. Subscription scheduler/email behavior is a separate existing workflow and was not changed. Tests mock outgoing email; no real messages were sent.

## Procurement relationship map

An ObjectId records a relationship; it does not by itself establish a cross-user responsibility, reviewer entitlement or disclosure grant. `department`, names and client IDs are never treated as such.

| Document | Persisted actors and relationships | Current endpoint boundary |
| --- | --- | --- |
| PR | `requestedBy` is server-set; `submittedBy`, `approvedBy`, `rejectedBy` are transition history. `items.itemType/item` identify canonical item, with quantity/unit/name snapshots; `legacyIdentity` distinguishes unresolved history. No explicit reviewer assignment. | `/api/purchase-requisitions` own list/detail for bounded actors requires exact `purchase_requests:view`, source grants and scalar requester equal to actor with `legacyIdentity:false`; company paths require company scope. Create, status, and RFQ conversion remain company-scoped; self-approval/rejection is prevented. |
| RFQ | `createdBy`, `sourceRequisition`, line `sourcePRLine`, invited `vendorIds`, quotation vendor and RFQ line references; no assigned owner/reviewer. | `/api/rfqs` list/detail/create/send/quotation/close and `/:id/purchase-order`, plus PR `/:id/rfq`, require their existing PR/PO and supplier/product/warehouse grants and company scopes. PR ownership alone grants none of these. Vendor eligibility is now guarded inside new RFQ conversions. |
| PO | `createdBy`, `submittedBy`, `approvedBy`; `vendorId`, optional `warehouseId`, optional header and line PR/RFQ/quotation references. These actor fields are workflow history, not assignments. | `/api/purchase-orders` list/detail/create/status retain PO action and source guards; approvals enforce maker-checker. RFQ conversion validates the persisted quotation, its RFQ/PR lines and guards its warehouse inside the transaction; direct creation now rejects caller-forged line lineage and nonzero receipt state. |
| GRN | `purchaseOrder`, server-derived `vendor`, `warehouse`, each `poLineId`, `receivedBy`, `postedBy`, `reversedBy`. `receivedBy` is set by the draft operation and may change on a later draft edit; it is not an approved assignee field. | `/api/grns` create/list/detail/update/delete/post/reverse retain GRN and source permission/company-scope guards. Warehouse must match a PO warehouse when specified, PO line must belong to that PO, and posting/reversal recheck transactional state. |
| Supplier bill | `createdBy`, `submittedBy`, `approvedBy`, `rejectedBy`, exception approval history; `purchaseOrder`, `supplier`, lines with `poLineId`, `grnsConsidered`, `accountsPayable`. These are not reviewer assignments. | `/api/purchase-bills` list/detail/create/update/delete/preview/submit/rematch/approve/reject retain supplier-bill action and company-source guards. Supplier/PO/line matches and creator/submitter versus approver separation remain in existing services. |
| Accounts payable | `purchaseBill`, `supplier`, payment audit actor/payment; no assigned manager or reviewer. | `/api/accounts-payable` list/detail/summary/aging require the existing compound permissions and company scope. A bill relation alone does not grant payable visibility. |
| Supplier payment | `recordedBy`, `reversedBy`, audit actors; supplier and allocations reference both payable and bill. These are historical actors, not responsibility assignments. | `/api/supplier-payments` list/detail/preview/create/reverse retain existing supplier/payment/bill/user action and company-source gates. Allocation services validate same supplier, payable/bill relationship and outstanding amount. |

Referenced product, supplier, warehouse and line IDs submitted by a caller are inputs to be validated against persisted records, not proof of entitlement. Existing scope/validation does not automatically confer access from PR to RFQ/PO/GRN/bill/payment. The legacy `/api/procurement` listing/approval and older material/stock/vendor-material endpoints are placeholders or blocked writes, not additional scoped workflows.

## Policy decision register

The owner has selected the following interim policies or directions. Priorities remain security/operational priorities, and any details or alternatives not expressly approved remain proposals.

| Decision | Owner selection | Current status |
| --- | --- | --- |
| RBAC-POL-01 — Calendar/reminders | A, clarified to preserve current established-role access temporarily | Interim behavior approved; independent reminder action mapping remains open. |
| RBAC-POL-02 — Procurement responsibility | A | Current company-scope and bounded PR requester access retained. |
| RBAC-POL-03 — Finance document scope | A | Current company-scoped access retained. |
| RBAC-POL-04 — Warehouse–item association | B | Explicit-assignment direction approved; detailed design and historical reconciliation remain prerequisites. |
| RBAC-POL-05 — External reminder recipients | A | Current external-address behavior retained temporarily. |
| RBAC-POL-06 — Reference deletion lifecycle | B | Prevent-hard-delete/deactivation direction approved; detailed design and rollout remain prerequisites. |

These selections do not authorize live-data changes, migrations or implementation of a new design. The detailed records below define what was and was not approved.

### P0 — General Calendar/reminder action mapping

**Owner-approved interim decision — 24 December 2026 (RBAC-POL-01, Option A clarification):** Preserve current general-reminder access temporarily; do not deny existing established-role access merely because a separate reminder permission mapping is pending. Keep additional personal-profile roles restricted. This retains the existing company-wide reminder scope for Admin/Super Admin and own-user reminder scope for Coordinator/Engineer, subject to the existing authentication and resource checks. Lead-linked reminders continue to require the existing `leads:view` and Lead-scope checks. Existing internal recipient eligibility and external `customerEmails` behavior remain unchanged.

This is approval of the interim behavior only. It does **not** approve an independent Calendar/Reminder module, an existing-module mapping, additional role access, a future workbook change, or implementation against live data. No application or database change is required to preserve the current behavior. The independent reminder action-authorization mapping remains **OPEN** for a later owner decision; the current unlinked-reminder route still has no separate workbook action gate.

1. **Question:** What independent workbook authority permits reminder list and create/send, especially when no Lead is linked?
2. **Relevant modules/actions:** no exact workbook module; candidate existing `leads:view/edit` applies semantically only to linked Lead access, not all reminders.
3. **Endpoints:** `GET /api/remainders`, `POST /api/remainders/addReminder`; frontend `/calendar` and reminder popup.
4. **Trusted relationship:** scalar `Reminder.userId`; optional scoped `leadId`; no persisted recipient ownership/assignment.
5. **Why not infer:** creator ownership answers which reminder, not whether an account may perform the action; a generic dashboard/Lead grant does not name Calendar privileges.
6. **Current behavior:** existing authenticated role/resource restriction; linked Lead requires `leads:view`; unlinked creation/list for allowed established actors has no workbook action check. Personal-profile roles remain fenced off. This is a known action-policy gap, not a blanket deny.
7. **Further owner approval needed:** choose an existing legitimate module/action mapping, or a separately governed workbook/version change outside this task, and specify who can see/create/send general versus Lead-linked reminders. The interim preservation decision above does not resolve this question.
8. **Alternatives (not implemented):** map only Lead-linked reminders to explicitly approved Lead actions and deny unlinked reminders pending a policy; retain owner-only reminders under an approved existing action; separately revise the permission workbook under its own governance.

### P1 — Procurement document responsibility and reviewer scope

**Owner-approved interim decision — 24 December 2026 (RBAC-POL-02: A):** Retain the current company-scoped Procurement paths for actors authorized by both effective workbook permissions and the existing resource-scope policy. Preserve the existing bounded requester-only PR list/detail. Company-wide Procurement scope is currently limited to authorized Admin and Super Admin accounts; a workbook grant, organizational hierarchy, department or parent-document relationship does not by itself expand scope. Existing maker-checker safeguards remain mandatory.

This approves the current interim boundary only. It does not approve document-owner or reviewer assignments, a Procurement-team scope, broader related-document disclosure, new user-role assignments, migrations, or live-data changes. Those possible future designs require separate approval. No application or database change is required to retain the approved behavior.

1. **Question:** Who may read and work on RFQ, PO, GRN and supplier bills belonging to another actor, and may a creator or PR requester see linked commercial data?
2. **Relevant actions:** `purchase_requests`, `purchase_orders`, `goods_receipt_grn`, `supplier_bills` view/create/edit/submit/approve and related `suppliers`, `products`, `warehouse_store`, `user_management` view.
3. **Endpoints:** PR status/RFQ conversion; all `/api/rfqs`, `/api/purchase-orders`, `/api/grns`, `/api/purchase-bills` routes.
4. **Relationships:** document creator/submitter/approver history and parent ObjectIds exist; an assigned responsibility or approved reviewer relationship generally does not.
5. **Why not infer:** PR requester, PO creator, warehouse member and prior approver have different business roles; quotation prices, supplier contact and other owners' records are independent protected sources.
6. **Current behavior:** bounded PR own list/detail only; company-source routes deny bounded actors; maker-checker remains in force.
7. **Further owner approval needed for any expansion:** define document-level read and action scopes, explicit responsibility/reviewer lifecycle, related-field disclosure, revocation and historical-data handling, without inheritance. The approved interim decision above retains current scope and does not approve expansion.
8. **Alternatives (not implemented):** explicit per-document assignees; centrally approved procurement team scope; carefully bounded actor-owned redacted views with independently authorized related data. Any new fields/workflows require separate approval and implementation.

### P1 — Supplier bills, payables and supplier-payment scope

**Owner-approved interim decision — 24 December 2026 (RBAC-POL-03: A):** Retain the existing company-scoped authorization for supplier bills, accounts payable and supplier payments. Access remains subject to the relevant effective workbook permissions, current company-source policies and existing relationship, maker-checker and transaction safeguards. A PR requester, PO creator, warehouse member, supplier relationship or payment recorder does not independently gain Finance access. Under the current source policy, company-wide Finance access is limited to authorized Admin and Super Admin accounts.

This approves the existing interim boundary only. It does not approve new Finance ownership or reviewer assignments, a Finance-team scope, broader disclosure, role assignments, migrations, or changes to live data. No application or database change is required to retain this behavior.

1. **Question:** Which actors may see or mutate bills/payables/payments, including financial and supplier details, and which reviewer approves them?
2. **Relevant actions:** `supplier_bills`, `supplier_payments`, `purchase_orders`, `goods_receipt_grn`, `suppliers`, `user_management` and product views plus applicable transaction actions.
3. **Endpoints:** `/api/purchase-bills`, `/api/accounts-payable`, `/api/supplier-payments` including preview, approval and reversal.
4. **Relationships:** bill creator/submitter/approver, payment recorder/reverser, supplier, PO, GRN and payable links; no approved financial ownership/assignment relation.
5. **Why not infer:** maker-checker exclusion is not reviewer selection, and supplier/PO linkage does not authorize disclosure or payment.
6. **Current behavior:** bounded actors fail company source checks; approved company actors remain subject to action, relationship and transactional guards.
7. **Further owner approval needed for any expansion:** explicit Finance responsibility, disclosure and reviewer policies, including cross-supplier constraints. The approved interim decision above retains the existing company-scope boundary.
8. **Alternatives (not implemented):** keep company-only; introduce explicitly assigned finance responsibility under a separately approved design. No accounting or payment integrity redesign is proposed here.

### P1 — Warehouse–item association without a balance

**Owner-approved policy direction — 24 December 2026 (RBAC-POL-04: B):** Introduce explicit warehouse–item assignments when this policy is implemented, rather than inferring an association from warehouse membership or an arbitrary Stock In request. The intended direction is to support appropriately authorized first Stock In and zero-balance reorder visibility through an active, trusted assignment while retaining historical balances and ledger entries when an assignment is deactivated.

Implementation requires a separately reviewed and approved design specifying the exact assignment permissions and scope, assignment/deactivation lifecycle and audit details, source and destination transfer behavior, existing-balance compatibility, and historical-data reconciliation. Existing balances must not be automatically converted or backfilled into assignments without separate approval. This policy approval does not authorize live-data changes, a migration or an immediate change to transfer/idempotency behavior. Until implementation is separately approved, the current existing-balance-only restrictions remain in force.

1. **Question:** Which items may a warehouse member initialize and see in no-balance reorder alerts?
2. **Relevant actions:** `inventory_stock:view/create`, `warehouse_store:view`, `products:view`, `product_categories:view`.
3. **Endpoints:** `/api/inventory/stock-in`, `/api/inventory/reorder-alerts`, low-stock summaries; document-linked GRN operations separately require procurement policy.
4. **Relationships:** persisted warehouse membership and existing `InventoryBalance`; neither establishes a missing item assignment.
5. **Why not infer:** item name, caller ID, department, stock history or an arbitrary first inbound request are not an authoritative warehouse–item assignment.
6. **Current behavior:** existing scoped balances work; no-balance first Stock In is denied and no-balance alerts are excluded. Transfers/receipt safeguards unchanged.
7. **Further owner approval needed before implementation:** the detailed assignment authority, creation/deactivation and transfer semantics, compatibility, and historical reconciliation. The owner has approved the explicit-assignment direction above, not an automatic backfill or a specific schema/API design.
8. **Alternatives (not implemented):** explicit assignment records; a separately approved opening-stock or GRN-based assignment workflow. No automatic assignment/backfill was performed.

### P2 — External recipient and delivery race policy

**Owner-approved interim decision — 24 December 2026 (RBAC-POL-05: A):** Retain the current external `customerEmails` behavior temporarily. Internal recipient IDs must continue to resolve only to users with explicitly stored `userDeleted:false` and `isWork:true`; no Engineer-only restriction is introduced. The external address channel remains separate and may contain an address that also belongs to an inactive or deleted internal account.

This decision does not approve new external-recipient restrictions, rate limits, domain rules, delivery retry/duplicate handling, transactional delivery coordination, or a new notification workflow. Those remain subject to separate review and approval. No reminder implementation or live data change is required to retain the current behavior.

1. **Question:** May senders address arbitrary external emails and how should deactivation race with email delivery?
2. **Relevant actions:** general reminder action remains unmapped; linked Lead additionally uses `leads:view`.
3. **Endpoint:** `POST /api/remainders/addReminder` and subsequent mail delivery.
4. **Relationships:** eligible internal `User` IDs and optional scoped Lead; external addresses are caller-supplied.
5. **Why not infer:** an external address can belong to an inactive user; the existing policy intentionally does not treat it as an internal ID or prohibit it.
6. **Current behavior:** explicit active/non-deleted internal ID filtering; existing external behavior unchanged; eligibility is not transactionally coupled to delivery.
7. **Further owner approval needed:** external ownership/domain/rate limits, eligibility recheck timing and failure/retry semantics. The approved interim decision above preserves current external-recipient behavior.
8. **Alternatives (not implemented):** retain current external behavior; restrict external domains or validated Lead contacts; implement a separately approved durable notification workflow.

### P2 — Long-term reference deletion and concurrent source changes

**Owner-approved policy direction — 24 December 2026 (RBAC-POL-06: B):** Prevent hard deletion of referenced business entities and use deactivation as the preferred lifecycle, while preserving historical documents, balances, ledger entries and references. The intended direction is also to prevent inactive entities from being selected for new business transactions under the eventual approved rules.

Implementation requires a separately reviewed and approved design defining the protected entity types, referring records and historical states; deletion/deactivation exceptions; historical snapshots and audit requirements; concurrent creation/deactivation safeguards; and deployment and rollback. This approval does not authorize live-data changes, automatic migrations, a tombstone/archival workflow, or immediate changes to existing deletion behavior. Until a specific implementation is approved, the current behavior and its documented limitations remain in force.

1. **Question:** Should vendor, warehouse or product deletion/deactivation be prohibited when historical PR/RFQ/PO/GRN documents reference them, and which historical states need protection?
2. **Relevant actions:** `suppliers:delete/edit`, `warehouse_store:delete/edit`, `products:delete/edit`, plus the respective PR/RFQ/PO/GRN actions and company scopes.
3. **Endpoints:** supplier and warehouse deletion/edit; direct PR/PO creation; RFQ and PO conversion; GRN draft creation/update.
4. **Relationships:** persisted document references listed above, but no universal delete policy covering all referenced document states.
5. **Why not infer:** audit retention, deactivation versus deletion and treatment of historic documents are business decisions; a reference alone does not define a valid deletion rule.
6. **Current behavior:** new RFQ vendor and RFQ-to-PO warehouse conversion transactions recheck/guard the selected records; this closes those tested concurrent delete windows. Direct create/GRN draft and other operations have not all acquired equivalent transactional guards, and a source may still be deleted after a conversion commits. Vendor deletion currently checks Accounts Payable and Supplier Payment history, not every procurement reference.
7. **Further owner approval needed before implementation:** the detailed lifecycle/deletion rules, protected references and historical-state handling, exceptions and rollout; separately prioritize transaction-safe guards for remaining paths. The owner has approved the prevent-hard-delete/deactivate direction above, not a specific schema, migration or implementation.
8. **Alternatives (not implemented):** prevent deletion when referenced; soft-deactivate with immutable snapshots; preserve tombstones under an approved retention policy. No new deletion rule or migration was introduced.

## Classification

| Area | Status | Evidence / remaining gap |
| --- | --- | --- |
| Product and product-setting action/source checks | **PASS** for the changed routes and tested synthetic overrides | Positive and denied API paths cover all three product types and five setting types with canonical and legacy Admin; full role/action permutations are not claimed. |
| Direct PO line identity and RFQ conversion reference races | **PASS** for the tested paths | Direct HTTP rejects spoofed line references; real-replica tests exercise vendor/warehouse deletion races and rollback. Later deletion and other reference paths remain open as above. |
| PR ownership, RFQ/PO/GRN and supplier-bill workflows | **PARTIAL** | Existing bounded PR ownership and company-scoped paths are retained; maker-checker/parent checks exercised in selected real-replica cases. Explicit bounded responsibility/reviewer policy is missing. |
| Calendar and reminders | **OPEN** | No exact workbook module/action mapping; current established-role scope and recipient policy remain in place. General action authorization requires owner decision. |
| Inventory and mixed dashboards | **PARTIAL** | Existing bounded balance/membership guards retained. No-balance association and procurement-linked scopes remain unresolved; transfer idempotency was not modified. |
| Leads, tickets, reports and exports | **PARTIAL** | Existing scope/compound checks inspected and selected regressions run; no exhaustive all-role/action certification or browser acceptance. |
| Finance transactions, Razorpay, subscription idempotency | **NOT APPLICABLE** to implementation | Excluded from redesign; no claim of new transaction-integrity certification. Existing supplier/bill relationship tests were used only as regression evidence. |

## Verification and limitations

The implementation does not certify every 14-role × route × action combination. Browser acceptance was intentionally not run. Database-dependent tests below use only new synthetic accounts/documents and explicitly verified disposable loopback replica sets. No development or production URI, migration, seed or live override was used. Tests for direct relationships and reminder recipients use synthetic data; mail delivery is mocked.

### Actual test results

- **Disposable MongoDB replica, real HTTP and Socket.IO:** from `backend`, with `RBAC14_LIFECYCLE_URI=mongodb://127.0.0.1:39284/codex-rbac14-lifecycle-test?replicaSet=codexRbac14Lifecycle` and `RBAC14_LIFECYCLE_PID=14368`, `node --test test/directPurchaseOrderSecurityMongo.integration.test.js` **1 passed**, 0 failed, 0 skipped; `node --test test/allRoleLifecycleMongo.integration.test.js` **2 passed**, 0 failed, 0 skipped. The latter includes 14 synthetic canonical snapshots, selected legacy compatibility, actual versioned override revocation and stale-session denial, all three product and five setting mutation variants, positive Admin mutations, and scoped Lead/ticket/socket cases. The direct PO test covers malformed/prototype item identity, each forged line link, nonzero receipt quantity, missing foreign vendor/warehouse, no write on rejection, valid Draft creation and bounded-role denial. This is not all roles × all actions.
- **Disposable MongoDB replica:** with `LEAD_IDENTITY_TEST_MONGODB_URI=mongodb://127.0.0.1:37197/codex-lead-identity-test?replicaSet=codexRbacValidation` and `MAKER_CHECKER_EXPECTED_MONGOD_PID=6756`, `node --test test/leadIdentity.integration.test.js` **15 passed**, 0 failed, 0 skipped. Email sending was mocked. The tests include scoped Lead/reminder references, active/inactive/deleted/malformed internal recipient eligibility and concurrent assignment protections.
- **Disposable MongoDB replica:** with `MAKER_CHECKER_TEST_MONGODB_URI=mongodb://127.0.0.1:37197/codex-rbac-maker-checker-test?replicaSet=codexRbacValidation` and the same PID, `node --test test/makerChecker.replica.integration.test.js` **13 passed**, 0 failed, 0 skipped. The added cases reject foreign PO lines, suppliers and warehouses, and deterministically race vendor/warehouse deletion against conversion, checking no dangling new record or partial PR/RFQ allocation. Existing tests cover maker-checker, concurrency, RFQ allocation and Super Admin safeguards.
- **Mock/loopback backend:** `node --require ./test/helpers/mockEmptyPermissionConfiguration.js --test test/phase62MasterSecurity.test.js test/coreBusinessAuthorization.test.js test/remainingModulesAuthorization.test.js test/directoryReminderPolicy.test.js test/resourceScopeService.test.js test/phase61SharedSecurity.test.js test/makerChecker.test.js test/financeAuthorization.test.js test/rbacRegistry.test.js`: **59 passed**, 0 failed, 0 skipped. `node --require ./test/helpers/mockEmptyPermissionConfiguration.js --test test/phase63FinanceSecurity.test.js test/authorizationService.test.js test/permissionEndpoints.test.js`: **20 passed**, 0 failed, 0 skipped. Model and configuration mocks mean these are not real-database results.
- **Frontend unit/server rendering:** `node --test test/allRolePermissionReadiness.test.js test/permissionModel.test.js test/permissionRendering.test.js test/sessionRecovery.test.js test/inventoryRequestId.test.js`: **36 passed**, 0 failed, 0 skipped. These are not browser tests.
- **Lint/build:** `node node_modules/eslint/bin/eslint.js src/components/ProductMasterPage.jsx src/components/ProductSettingPage.jsx src/permissions/routePermissions.js` passed from `frontend`. Targeted backend ESLint (`no-unreachable`, `no-dupe-keys`, `no-constant-condition`) and `node --check` passed for changed JavaScript. `node node_modules/vite/bin/vite.js build --outDir ..\.tmp-rbac-policy-build` passed with the existing large-chunk warning. `git diff --check` passed.
- **Intermediate failure:** one all-role run rejected the supposed valid direct PO with 400 because its synthetic fixture omitted the required PO number. The fixture was corrected; the final runs above passed. No production validation or permission was relaxed.
- **Not run:** authenticated browser acceptance (explicitly excluded); the full backend package suite, which includes tests that load application `.env` and migration-related files; exhaustive role × route × action tests; live email; existing Inventory transfer idempotency suite in this continuation (its implementation was untouched).

## Files changed and safety

Changed: `backend/routes/productMasterRoutes.js`, `backend/routes/productSettingRoutes.js`, `backend/controllers/purchaseOrder/purchaseOrderController.js`, `backend/services/procurementIdentityService.js`, `backend/test/coreBusinessAuthorization.test.js`, `backend/test/phase62MasterSecurity.test.js`, `backend/test/allRoleLifecycleMongo.integration.test.js`, `backend/test/directPurchaseOrderSecurityMongo.integration.test.js` (new), `backend/test/makerChecker.replica.integration.test.js`, `frontend/src/components/ProductMasterPage.jsx`, `frontend/src/components/ProductSettingPage.jsx`, `frontend/src/permissions/routePermissions.js`, `frontend/test/permissionModel.test.js`, and this report. No reminder code, workbook, registry, permission editor, Finance/Razorpay code or Inventory transfer implementation was changed.

The two single-node replica sets were newly created on loopback with verified process ID, port, replica name, exact data directory and dedicated empty synthetic databases. Their fixture databases were verified absent after the tests, both verified processes were shut down, and only task-created replica/build directories were removed. No development or production database, real account/data or real email was used. No dependency was installed and no commit or push was made. Pre-existing worktree state was inspected and preserved.

The workbook SHA-256 remains `7922d804220ade8f22f0cd08fffe3d99961f48b887448650caeecf682afe62f3`; source registry version remains `rbac-workbook-v1`. Baseline workbook/registry decisions and role assignments were not changed. Registry tests and synthetic snapshots checked all 14 roles, 30 modules, eight actions and 3,360 decisions.
