const express = require("express");
const controller = require("../controllers/accountsPayableController");
const { protect } = require("../middleware/auth");
const { authorize } = require("../middleware/authorize");
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const { validateIdFilters } = require('../middleware/validateIdFilters');
const router = express.Router();
// Accounts Payable is a read-only supplier-bill projection; no separate
// workbook module exists, so it uses the canonical supplier_bills:view grant.
router.use(protect, authorize("supplier_bills", "view"), authorize('supplier_payments', 'view'), authorize('purchase_orders', 'view'), authorize('suppliers', 'view'), authorize('user_management', 'view'), requireCompanySourceScopes('accounts_payable', 'supplier_bill', 'supplier_payment', 'purchase_order', 'vendor', 'user_directory'));
router.get("/summary", controller.summary);
router.get("/aging", validateIdFilters('supplier'), controller.aging);
router.get("/", validateIdFilters('supplier'), controller.list);
router.get("/:id", controller.detail);
module.exports = router;
