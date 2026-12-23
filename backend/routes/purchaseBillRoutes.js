const express = require("express");
const controller = require("../controllers/purchaseBillController");
const { protect } = require("../middleware/auth");
const { authorize } = require("../middleware/authorize");
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const { validateIdFilters } = require('../middleware/validateIdFilters');
const router = express.Router();

router.use(protect);
const billSources = () => [authorize('purchase_orders', 'view'), authorize('goods_receipt_grn', 'view'), authorize('suppliers', 'view'), authorize('products', 'view'), authorize('product_categories', 'view'), authorize('user_management', 'view'), requireCompanySourceScopes('supplier_bill', 'purchase_order', 'grn', 'vendor', 'product_master', 'product_categories', 'user_directory', 'accounts_payable')];
router.get("/", authorize("supplier_bills", "view"), ...billSources(), validateIdFilters('supplier', 'purchaseOrder'), controller.list);
router.post("/match-preview", authorize("supplier_bills", "create"), ...billSources(), controller.matchPreview);
router.post("/", authorize("supplier_bills", "create"), ...billSources(), controller.create);
router.get("/:id", authorize("supplier_bills", "view"), ...billSources(), controller.getOne);
router.put("/:id", authorize("supplier_bills", "edit"), ...billSources(), controller.update);
router.delete("/:id", authorize("supplier_bills", "delete"), ...billSources(), controller.remove);
router.post("/:id/submit", authorize("supplier_bills", "submit"), ...billSources(), controller.submit);
router.post("/:id/rematch", authorize("supplier_bills", "edit"), ...billSources(), controller.rematch);
router.post("/:id/approve", authorize("supplier_bills", "approve"), ...billSources(), controller.approve);
router.post("/:id/approve-exception", authorize("supplier_bills", "approve"), ...billSources(), controller.approveException);
router.post("/:id/reject", authorize("supplier_bills", "approve"), ...billSources(), controller.reject);

module.exports = router;
