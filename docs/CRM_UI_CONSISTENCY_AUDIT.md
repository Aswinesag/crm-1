# CRM UI, typography and visual consistency audit

Date: 24 December 2026. Workspace: `D:\crm`. Audit only; no UI remediation was implemented.

## A. Executive summary

The CRM has a recognizable orange/white/gray visual language and a broadly consistent system-sans font stack, but it does **not** have a consistently applied component system. A high-impact source/build finding is that procurement and finance screens use component-library classes such as `btn-primary`, `input-bordered` and `badge-success` that are not defined in the inspected production CSS. Some controls consequently lack their intended component styling. Public authentication screens also have measured contrast and focus-indicator issues. The audit found no evidence of a missing custom font or competing font-family declarations in application source; platform-specific system font fallback is intentional under the current stack.

**Issue register:** 0 critical, 3 high, 7 medium, 2 low. High priority reflects risk to readability and action discoverability; it does not claim authenticated pages were visually reproduced. Responsive conclusions apply only to the public routes tested. Authenticated module responsiveness and role-dependent rendering remain unverified. Overall risk is **high for interaction clarity/accessibility**, with substantial uncertainty because safe authenticated browser data was unavailable.

## B. Frontend inventory and method

- `frontend/src/App.jsx` declares 97 `Route` nodes: one `/` layout container and **96 renderable route entries**, counting its index destination and the `*` fallback. Dynamic patterns count once each, not once per record. The AST inventory resolves each destination to its source component. The route checklist below covers all 96 entries through route/source-pattern inspection; this means component source and shared patterns were inventoried, **not** that every conditional form, modal or data state was interactively exercised or that every line in all 198 source files was manually inspected.
- Core shell: `components/Layout.jsx`, `Sidebar.jsx`, `Navbar.jsx`, `permissions/RouteBoundary.jsx`, `PermissionContext.jsx`, `routePermissions.js`. Shared implementations include `ProductMasterPage.jsx`, `ProductSettingPage.jsx`, `InventoryWorkspace.jsx`, `WarehouseMemberships.jsx`, `WarehouseItemAssignments.jsx`, `MatrixTable.jsx`, `UserTable.jsx`, PR and procurement table components, and `CalendarComponent.jsx`. Several billing, dispatch and manufacturing screens define their own cards, tables and dialogs.
- Styling: `src/index.css` imports Tailwind and Leaflet CSS; `src/css/scrollbar.css` supplies scrollbar and fixed table widths and is imported by Sidebar and some pages. `vite.config.js` enables Tailwind's Vite plugin. No application-specific theme/token stylesheet, CSS modules, styled-components setup, font-face declaration, external font stylesheet, or local font file was found by source search. Tailwind supplies generated theme variables. The inspected built CSS does not define the semantic component classes described in UI-01. `frontend/package.json` does not list DaisyUI; the only observed `.table` rule is Tailwind `display:table`, not a component table skin. `dist` was served read-only; it was not rebuilt during this audit.
- Fonts/assets: the generated CSS specifies `ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"` as its sans stack. The public pages' computed browser family matched it. Actual installed glyph font and weights on every operating system were not inspected. `font-mono` is intentional on some tracking identifiers; no indication establishes missing glyphs. Raster logos, inline SVGs and `react-icons` (multiple icon families) are used; `lucide-react`, Heroicons and Headless UI are installed dependencies, but installed packages alone do not prove a visual style is in use.
- Browser: existing Edge headless with an isolated blank temporary profile, loopback read-only static server serving the already-built `frontend/dist`, no login, no data writes or API calls. Public pages were opened in the browser at 1920×1080, 1440×900, 1366×768, 768×1024 and 390×844; DOM bounds/font metrics were measured at all five. Screenshots were captured and visually inspected at **390×844 only** for `/login`, `/forgot-password`, `/reset-password/synthetic/synthetic` and the wildcard `/register` response. Other viewport results are geometry checks, not visual certification. Public authentication forms were not submitted. Browser screenshots were transient rather than added to the repository. `dist` is a prior build and may not reflect every current uncommitted source change, especially protected modules.

## C. Typography

| Aspect | Evidence and assessment |
| --- | --- |
| Primary family | System sans stack above; public UI computed the same family. No branded webfont is explicitly loaded. Platform-dependent font choice is expected, not itself a defect. |
| Explicit other families | `font-mono` for tracking IDs in `pages/DeliveryAndDispatch/DispatchOrders.jsx:507` and `PackingList.jsx:500`; reasonable identifier treatment but not applied uniformly to all identifiers. |
| Weights | `font-medium`, `font-semibold`, `font-bold`, and `font-extrabold` coexist. Public login computed 700 heading, 400 inputs and 600 button; font availability/substitution on non-test OS is unverified. |
| Size hierarchy | `text-xs` (~12px), `text-sm` (~14px), base (~16px), `text-lg` (~18px), `text-xl` (~20px), `text-2xl` (~24px), `text-3xl` (~30px), `text-4xl` (~36px) recur. For example Dashboard title uses responsive `text-xl md:text-2xl` (`Dashboard.jsx:381`); Calendar `text-lg md:text-xl` (`Calendar.jsx:12`); RFQ list `text-3xl` (`procurement/RFQList.jsx:107`); master-data titles `text-2xl` (`ProductMasterPage.jsx:52`). These are source classes, not universal computed measurements. Some differences are intentional by content hierarchy; comparable page titles lack an explicit common rule. |
| Auth typography | At 390×844, Login heading 30px/700, input 16px/400, primary button 16px/600; Forgot and Reset headings 30px/700 and buttons 18px/600. This is a measured visual inconsistency, not a different font family. |
| Line-height and tracking | Tailwind defaults dominate. Uppercase `tracking-wider` appears on legacy table headers, while other tables omit it (e.g. `UserTable.jsx:164` versus `ProductMasterPage.jsx:54`). No intentional global body line-height/letter-spacing contract was found beyond Tailwind defaults. |
| Numbers and dates | `toLocaleString`, `toLocaleDateString`, and explicit `en-IN` options vary, e.g. `procurement/PurchaseOrderDetails.jsx:19` and `BillingAndFinance/SupplierPayments.jsx:19`. Actual formatting depends on browser locale. A consistent financial display policy was not established. |

## D. Existing visual baseline and design-system observations

The most defensible baseline is the **existing tendency**, not an approved design system: system sans, orange primary actions, gray text/background, white cards with rounded corners and modest shadows; page headings often 20–24px semibold/bold; form controls with borders, rounded corners and orange focus treatment; overflow-wrapped tables; and green/yellow/red status cues. `ProductMasterPage.jsx:52-55` and `ProductSettingPage.jsx:82-110` show a relatively cohesive variant. This baseline is not universal, and the semantic component classes in UI-01 prevent claiming consistent rendering.

- **Color:** orange-500, orange-600 and hardcoded `#FB6514`/`#C2410C` coexist, with green/yellow/red and blue informational uses. Status-specific color differences may be intentional; contrast requires measurement in the actual UI. White on the measured login orange is not sufficiently contrasted for its 16px semibold label (UI-02).
- **Spacing/sizing:** shell uses `main` padding `p-4` (`Layout.jsx`); pages independently add `p-6`, `mt-4`, `space-y-5`, etc. Modal width patterns range from `w-[500px]` to responsive `max-w-2xl` and `max-w-6xl`. Compare `ReminderPopup.jsx:115` and `ProductSettingPage.jsx:108`.
- **Borders/shadows:** `rounded-md`, `rounded-lg`, `rounded-xl`, `shadow`, `shadow-md` and `shadow-lg` coexist without a documented hierarchy. Variations may be purposeful; source evidence alone does not establish a visible defect per page.
- **Buttons/forms:** explicit orange utility controls with hover/focus styles coexist with unresolved semantic classes. Auth controls also use different sizes and focus treatments. Multiple icon families are used without a documented icon-size standard.
- **Tables:** many legacy and finance lists use uppercase gray headers; product/inventory tables use compact gray headers and explicit padding. Several intentionally wrap `overflow-x-auto`; horizontal scrolling is not by itself a defect. Semantic `table table-zebra` is not a styled zebra table in the inspected CSS.
- **Dialogs/badges:** custom fixed overlays, native `window.confirm`/`window.prompt`, and component-style badges coexist. `PermissionManagement.jsx:34-45` uses browser confirmations; modal affordances thus vary. No screenshot establishes a specific stacking failure.

## E. Route-by-route checklist

Legend: **S** = route/component source and patterns inventoried; **NV** = not visually verified (no safe authenticated synthetic account/data); **V390** = screenshot visually inspected at 390×844 plus five-viewport DOM geometry; **F** = wildcard fallback, not a dedicated `/register` route. A source check is not a successful page render. Shared/modal issue IDs identify applicable or potentially applicable patterns, not proof every route exhibits a defect. All `S/NV` pages require authenticated visual review at all five sizes.

| Route | Component / source result | Verification |
| --- | --- | --- |
| `/` | Dashboard — responsive title/cards, shared shell | S/NV |
| `/employee/edit` | EditEmployee — edit form | S/NV |
| `/leads` | Leads — list, scroll, modal | S/NV |
| `/leads/create` | CreateLead — form and breakpoint grid | S/NV |
| `/delivery/edit/:id` | EditDelivery — form, responsive sections | S/NV |
| `/tickets` | ViewTickets — scrollable list | S/NV |
| `/tickets/:id` | TicketDetails — detail | S/NV |
| `/editLead/:id` | EditLead — edit form | S/NV |
| `/purchase-request` | PurchaseRequest — list | S/NV |
| `/erp-dashboard` | ERPDashboard — cards/charts | S/NV |
| `/purchase-requisitions` | PurchaseRequisitionPage / PRTable — semantic classes, UI-01 | S/NV |
| `/rfqs` | RFQList — 3xl title, custom table | S/NV |
| `/procurement/rfq/create` | CreateRFQ — semantic controls, UI-01 | S/NV |
| `/procurement/rfqs/:id` | RFQDetails — semantic controls/table, UI-01 | S/NV |
| `/procurement/purchase-orders` | PurchaseOrderList / PurchaseOrderTable — UI-01 | S/NV |
| `/procurement/purchase-orders/:id` | PurchaseOrderDetails — UI-01 | S/NV |
| `/procurement/grns` | GRNList / GRNTable — UI-01 | S/NV |
| `/procurement/grns/create` | CreateGRN / GRNItemsTable — UI-01 | S/NV |
| `/procurement/grns/:id` | GRNDetails — UI-01 | S/NV |
| `/procurement/purchase-bills` | PurchaseBillList — UI-01 | S/NV |
| `/procurement/purchase-bills/new` | CreatePurchaseBill — UI-01 | S/NV |
| `/procurement/purchase-bills/:id` | PurchaseBillDetails — UI-01 | S/NV |
| `/invoice-management` | InvoiceManagement — table/dialog | S/NV |
| `/credit-notes` | CreditNotes — table/dialog | S/NV |
| `/debit-notes` | DebitNotes — table/dialog | S/NV |
| `/customer-payments` | CustomerPayments — table/dialog | S/NV |
| `/subscriptions` | Subscriptions — form/table | S/NV |
| `/supplier-payments` | SupplierPayments — semantic controls, UI-01 | S/NV |
| `/supplier-payments/:id` | SupplierPaymentDetails — UI-01, UI-09 | S/NV |
| `/accounts-payable` | AccountsPayable — UI-01 | S/NV |
| `/accounts-payable/:id` | AccountsPayableDetails — UI-01, UI-09 | S/NV |
| `/expenses` | Expenses — table/dialog | S/NV |
| `/customer-ledger` | CustomerLedger — table/dialog | S/NV |
| `/supplier-ledger` | SupplierLedger — table/dialog | S/NV |
| `/cash-bank-management` | CashBankManagement — table/dialog | S/NV |
| `/gst-management` | GSTManagement — table/dialog | S/NV |
| `/dispatch-orders` | DispatchOrders — table/dialog; mono tracking | S/NV |
| `/packing-list` | PackingList — table/dialog; mono tracking | S/NV |
| `/vehicle-allocation` | VehicleAllocation — table/multi-column dialog; UI-07 risk | S/NV |
| `/shipment-tracking` | ShipmentTracking — table/map/dialog | S/NV |
| `/delivery-challan` | DeliveryChallan — table/dialog | S/NV |
| `/delivery-confirmation` | DeliveryConfirmation — table/dialog | S/NV |
| `/transporters-master` | TransportersMaster — table/dialog | S/NV |
| `/returns` | Returns — table/dialog | S/NV |
| `/product-master/products` | Products → ProductMasterPage — shared form/table | S/NV |
| `/product-master/raw-materials` | RawMaterials → ProductMasterPage | S/NV |
| `/product-master/components` | Components → ProductMasterPage | S/NV |
| `/inventory/overview` | InventoryWorkspace overview, 800px min table | S/NV |
| `/inventory/stock-in` | InventoryWorkspace form | S/NV |
| `/inventory/stock-out` | InventoryWorkspace form | S/NV |
| `/inventory/transfer` | InventoryWorkspace form | S/NV |
| `/inventory/audit` | InventoryWorkspace form | S/NV |
| `/inventory/transactions` | InventoryWorkspace table | S/NV |
| `/inventory/reorder-alerts` | InventoryWorkspace table | S/NV |
| `/product-settings/categories` | Categories → ProductSettingPage | S/NV |
| `/product-settings/subcategories` | SubCategories → ProductSettingPage | S/NV |
| `/product-settings/brands` | Brands → ProductSettingPage | S/NV |
| `/product-settings/units` | Units → ProductSettingPage | S/NV |
| `/product-settings/hsn-codes` | HsnCodes → ProductSettingPage | S/NV |
| `/product-settings/warehouses` | Warehouses → ProductSettingPage, membership/assignment dialogs | S/NV |
| `/bom` | BOM — table/dialog | S/NV |
| `/production-planning` | ProductionPlanning — table/dialog | S/NV |
| `/production-orders` | ProductionOrders — table/dialog | S/NV |
| `/material-issue` | MaterialIssue — table/dialog | S/NV |
| `/work-orders` | WorkOrders — table/dialog | S/NV |
| `/assembly-process` | AssemblyProcess — table/dialog | S/NV |
| `/quality-control` | QualityControl — table/dialog | S/NV |
| `/finished-goods-entry` | FinishedGoodsEntry — table/dialog | S/NV |
| `/production-costing` | ProductionCosting — table/dialog | S/NV |
| `/ticket` | Ticket — create/support screen | S/NV |
| `/opportunities` | Opportunities — table/dialog, fixed width rule | S/NV |
| `/enquiry` | Enquiry — table | S/NV |
| `/view/:type/:id` | LeadView — detail | S/NV |
| `/quotation` | Quotation — fixed-width table | S/NV |
| `/addQuotation/:id` | AddQuotation — form/dialog | S/NV |
| `/converted` | Converted — table | S/NV |
| `/convertedView/:id` | ConvertedView — detail | S/NV |
| `/delivery` | Delivery — table | S/NV |
| `/followup` | FollowUp — table | S/NV |
| `/account` | Account — cards/list | S/NV |
| `/accountView/:id` | AccountView — detail/table | S/NV |
| `/report` | Report — preview/export | S/NV |
| `/leadsHistory` | LeadsHistory — table | S/NV |
| `/leadsHistoryView` | HistoryDetails — detail | S/NV |
| `/calendar` | Calendar / CalendarComponent / ReminderPopup | S/NV |
| `/activityLogs` | ActivityLogs — filters/list | S/NV |
| `/createUser` | CreateUser — form | S/NV |
| `/users` | Users / UserTable — table/edit overlay | S/NV |
| `/usersView` | UserDetails — detail | S/NV |
| `/permission-management` | PermissionManagement / MatrixTable — scrollable matrix | S/NV |
| `/trash` | Trash — fixed-width table | S/NV |
| `/profile` | Profile — account settings | S/NV |
| `/login` | Login — rendered; UI-02/04/11/12 | V390 |
| `/forgot-password` | ForgotPassword — rendered; UI-02/03/11 | V390 |
| `/reset-password/:uid/:uToken` | ResetPassword — synthetic route params, no submission; UI-02/03/11 | V390 |
| `*` (tested `/register`) | NotFound fallback rendered; `/register` is not a registered screen; UI-04 | V390/F |

Non-route components such as `FollowUpView`, `QuotationView`, `EnquiryView`, `OpportunityView`, `LeadsView` and `DetailsExample` are imported in `App.jsx` but are not themselves declared as destinations there. Components/forms can also appear inside other screens; their complete rendered state coverage is not implied by route coverage. The simulation controls are embedded in Delivery & Dispatch rather than a separate declared simulation route. No dedicated customer/contact route was found beyond the account/lead-related screens listed.

## F. Responsive findings

Public route screenshots at 390×844 showed contained login/recovery/fallback cards; measured document `scrollWidth` equaled viewport width at all five requested sizes. At 768×1024 the login layout is two columns (`md:grid-cols-2`) and the welcome heading wraps; this is not automatically a defect. At 390×844 the marketing panel is hidden by design, and visible inputs/button fit. These results do **not** establish responsive behavior for authenticated pages, menus, tables, dialogs, or a mobile browser's touch/keyboard behavior.

Source-only risks: the reminder dialog explicitly requests 500px width without an explicit max-width (`ReminderPopup.jsx:115`); fixed table widths (`scrollbar.css:11-33`) and the Users edit panel (`UserTable.jsx:295`) need real narrow-screen checks. Inventory's 800px minimum table is deliberately horizontally scrollable; inspect discoverability, not merely the existence of scroll. No actual 390px overflow measurement was performed for these authenticated screens.

## G. Role-dependent UI

The shell gates its outlet through permission loading and `RouteBoundary`; the permission screen conditionally exposes editing based on effective grants and role constraints (`PermissionManagement.jsx:28-30`). Hidden actions and different data are expected authorization outcomes, not visual defects. `RouteBoundary.jsx:9-12` provides loading, unavailable/retry/sign-out and access-denied text; these states have not been visually tested here. Product settings, inventory forms and user actions also vary by effective snapshot/profile. Account switching, permission refresh, revoked-action gaps and UI/backend permission alignment were not checked in the browser and must not be inferred as passing or failing.

## H. Prioritized issue register

All line references are current workspace source. “Code/build” means a source and/or built stylesheet finding, not an authenticated visual reproduction. Where viewport is absent, none was visually tested.

| ID | Severity | Module / route | Evidence, actual vs expected, likely cause and recommended correction | Status |
| --- | --- | --- | --- | --- |
| UI-01 | High | Procurement, supplier finance; `/purchase-requisitions`, `/procurement/grns`, `/procurement/purchase-bills`, `/supplier-payments`, `/accounts-payable`, associated details | `PRTable.jsx:5`, `procurement/GRNTable.jsx:3`, `PurchaseBillList.jsx:14-16`, `SupplierPayments.jsx:19`: semantic `btn`, `btn-primary`, `input-bordered`, `badge-success`, `bg-base-100`, `table-zebra` lack corresponding definitions in the inspected built CSS; `.table` only means `display:table`. Expected visually distinguishable controls, inputs, cards, statuses and table spacing comparable to Product Master. Root cause is semantic classes without their component stylesheet/plugin. Audit the intended dependency/design choice and replace or correctly provide those styles in a separately approved fix; do not assume all rules are absent merely because examples are. | Code/build confirmed; affected authenticated screens not visually verified. |
| UI-02 | High | Auth `/login`, `/forgot-password`, reset | Login `Login.jsx:156-157` computed white `#fff` on RGB(255,105,0), contrast **2.89:1** at 16px/600. Recovery buttons `ForgotPassword.jsx:51`, `ResetPassword.jsx:57` measured white on RGB(245,74,0), **3.58:1** at 18px/600. Expected readable normal-size action labels with at least 4.5:1; darken action background or adjust foreground while preserving orange identity. | Visually inspected at 390×844; computed colors and contrast measured there. |
| UI-03 | High | Auth `/forgot-password`, reset; possible shared reminder forms | `ForgotPassword.jsx:45`, `ResetPassword.jsx:51`: focused input had `outline-style:none`, `box-shadow:none`, unchanged gray border in browser; `ReminderPopup.jsx:125-222` uses similar `outline-none` without focus styles. Expected a clearly visible keyboard focus. Add a consistent focus-visible ring/border in a future change; no reminder dialog was rendered. | Recovery focus computed at 390×844; reminder is code-only risk. |
| UI-04 | Medium | Auth `/login` → `/register` | `Login.jsx:165` offers Register; `App.jsx` contains no `/register` route, so the link resolves to the 404 wildcard. Expected a valid destination or no misleading action, subject to owner policy. Remove/retarget only after confirming intended onboarding. | 404 screenshot at 390×844; no registration submitted. |
| UI-05 | Medium | Global typography: CRM, Procurement, Inventory, Finance | `Calendar.jsx:12` uses `text-lg md:text-xl`, `Dashboard.jsx:381` uses `text-xl md:text-2xl`, `ProductMasterPage.jsx:52` uses `text-2xl`, `RFQList.jsx:107` uses `text-3xl`; comparable page-title roles have no shared hierarchy. Expected a documented scale with exceptions for content type. Define and apply a measured title/body/table scale after visual review; avoid treating every deliberate hierarchy difference as a defect. | Source-only comparison. |
| UI-06 | Medium | Global layout/cards/tables | `Layout.jsx` uses `p-4` while e.g. `CreateGRN.jsx:21` adds `p-6`; legacy tables use uppercase/tracked headers while master tables use smaller neutral headers (`UserTable.jsx:164`, `ProductMasterPage.jsx:54`). Expected a consistent page/container and table rhythm. Agree reusable spacing and table patterns before consolidating; preserve information density where justified. | Source-only inconsistency; actual cross-page proportions unverified. |
| UI-07 | Medium | Reminder modal; `/calendar` and contexts that open it | `ReminderPopup.jsx:115` fixes width at 500px with no explicit `max-w-full`, unlike `ProductSettingPage.jsx:108` (`w-full`/max width). Expected a viewport-constrained, scrollable dialog. Test at 390×844 with keyboard and long content; add a responsive cap if confirmed. CSS flex shrinking may mitigate this: no clipping is asserted without render. | Source-only responsive risk. |
| UI-08 | Medium | `/users`, `/trash`, `/quotation`, `/opportunities` | `css/scrollbar.css:11-33` sets discrete fixed `#table-width-fixed` widths of 290/350/400/530/790px in breakpoint bands; callers include `Users.jsx:48`, `Trash.jsx:116`, `Quotation.jsx:95`, `Opportunities.jsx:233`. Expected container-relative sizing with intentional table scroll. Test with expanded/collapsed sidebar and actual widths; replace fixed widths only if verified problematic. | Source-only responsive risk; no viewport failure claimed. |
| UI-09 | Medium | `/accounts-payable/:id`, `/supplier-payments/:id`, also RFQ detail | `AccountsPayableDetails.jsx:8`, `SupplierPaymentDetails.jsx:8`, `procurement/RFQDetails.jsx:7`: a failed load toasts but keeps data null, so the page continues to display “Loading…” rather than a persistent error/retry/empty state. Expected loading to end with a clear actionable outcome. Track error state and provide retry while preserving authorization. | Code-confirmed control flow; not visually reproduced with backend. |
| UI-10 | Medium | Finance, Procurement, Dispatch identifiers | `PurchaseOrderDetails.jsx:19` uses default locale currency formatting; `SupplierPayments.jsx:19` uses `en-IN`/two decimals; tracking IDs use mono in `DispatchOrders.jsx:507`/`PackingList.jsx:500` while other IDs do not. Expected comparable financial amounts/identifiers to use documented formatting and alignment. Define a shared formatting policy after stakeholder review. | Source-only; actual numeric outputs not checked. |
| UI-11 | Low | Auth screens | Login uses a 16px primary label (`Login.jsx:156`) while recovery uses 18px (`ForgotPassword.jsx:51`, `ResetPassword.jsx:57`); recovery uses a different gray panel and button orange. Expected consistent related controls unless an intentional emphasis is documented. Harmonize after contrast/focus correction. | Public browser metrics and 390×844 screenshots. |
| UI-12 | Low | Login password visibility control | `Login.jsx:135-146`: icon-only button has no accessible text/`aria-label`; measured icon hit box is 20×20 CSS pixels at 390×844. Expected clear purpose and a comfortable target. Add a state-specific accessible name and suitably sized hit area without changing its function. | 390×844 browser geometry; accessible name established from source. |

## I. Recommended remediation order — future work only

1. **Global typography:** document the existing system-sans stack, heading/body/table scale and weight use; verify actual font/glyph rendering on target operating systems.
2. **Shared design tokens/global styles:** agree orange/neutral/semantic colors and measurable contrast/focus states; resolve semantic component CSS deliberately before relying on component class names.
3. **Shared components:** normalize primary/secondary/danger buttons, fields/selects, status badges, table density, empty/error/loading patterns and dialog behavior without changing business logic.
4. **Page-specific corrections:** confirm broken registration destination, permanent loading states and inconsistent data formatting; review long IDs, finance values and action placement with synthetic data.
5. **Responsive:** authenticate only in an isolated environment, then test sidebar, calendar/reminders, tables, drawers and dialogs at all five requested viewports and with long data.
6. **Role-dependent rendering:** test loading, unavailable, denied, read-only, action visibility and account switching across representative effective permission snapshots; distinguish policy differences from visual gaps.

## J. Coverage and limitations

- **96 renderable route entries discovered**, including index and wildcard; **96 route/component entries inventoried through code/pattern inspection**; **4 visually inspected** at 390×844 (three public route patterns and wildcard via `/register`); **92 not visually verified**. The `/` layout container is counted separately and is not an additional destination.
- Five viewport geometries were measured for the four public responses: 1920×1080, 1440×900, 1366×768, 768×1024, 390×844. Only 390×844 screenshots were visually inspected. No responsive observation is claimed for the other 92 destinations.
- Browser automation used the existing Edge executable and existing `ws` dependency through DevTools, not an authenticated test framework; no synthetic accounts or test database were available. No bypass of authentication/RBAC was attempted. No production/development database was accessed. Screenshots are transient and not committed/attached. No full interaction, data-loaded state, dark mode, assistive technology, iOS/mobile keyboard, print/export or cross-browser audit was performed.
- The audit uses source evidence for authenticated routes; conditional controls, long data, overlays and actual applied style still need follow-up. Built CSS was inspected from the prior build; it is evidence of that artifact, not a guarantee of deployed configuration. A source/build result is not described as a live screen observation.

## K. Integrity verification

Before the audit, `git status --short` showed the pre-existing changes listed below. The final `git status --short` contained exactly those entries plus `?? docs/CRM_UI_CONSISTENCY_AUDIT.md`; no other status entries changed. No application source, stylesheet, asset, configuration, test, database, workbook or permission record was changed by the audit. No dependencies were installed and no commit/push was made. The temporary browser profiles and screenshot were removed, and the read-only local server was stopped.

```text
 M backend/controllers/grn/grnController.js
 M backend/controllers/invoiceController.js
 M backend/controllers/productMasterController.js
 M backend/controllers/productSettingsController.js
 M backend/controllers/purchaseBillController.js
 M backend/controllers/scopedInventoryReadController.js
 M backend/controllers/vendor/vendorController.js
 M backend/routes/inventoryRoutes.js
 M backend/routes/productMasterRoutes.js
 M backend/routes/productSettingRoutes.js
 M backend/routes/vendor/vendorRoutes.js
 M backend/routes/warehouseRoutes.js
 M backend/services/canonicalInventoryService.js
 M backend/services/resourceScopeService.js
 M backend/services/warehouseScopedMutation.js
 M backend/services/warehouseScopedTransfer.js
 M backend/test/inventoryScopedReadsMongo.integration.test.js
 M frontend/src/components/ProductSettingPage.jsx
 M frontend/src/pages/inventory/InventoryWorkspace.jsx
 M frontend/src/services/inventoryService.js
?? backend/controllers/warehouseInventoryReconciliationController.js
?? backend/controllers/warehouseItemAssignmentController.js
?? backend/models/WarehouseItemAssignment.js
?? backend/services/referenceProtectionService.js
?? backend/services/warehouseItemAssignmentService.js
?? backend/test/warehouseItemAssignmentMongo.integration.test.js
?? docs/RBAC_POL_04_06_FOLLOWUP_REPORT.md
?? docs/RBAC_POL_04_06_IMPLEMENTATION_REPORT.md
?? frontend/src/components/WarehouseItemAssignments.jsx
?? frontend/src/components/assignmentPresentation.js
?? frontend/test/warehouseAssignments.test.js
```
