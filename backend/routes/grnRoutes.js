const express = require("express");

const router = express.Router();

const {
  createGRN,
  getAllGRNs,
  getSingleGRN,
  updateGRN,
  deleteGRN,
  postGRN,
  reverseGRN,
} = require("../controllers/grn/grnController");

const { protect } = require("../middleware/auth");
const { authorize } = require('../middleware/authorize');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');

router.use(protect);

// ==============================================
// CREATE GRN
// ==============================================
const grnWriteSources = () => [authorize('purchase_orders', 'view'), authorize('suppliers', 'view'), authorize('warehouse_store', 'view'), authorize('products', 'view'), requireCompanySourceScopes('grn', 'purchase_order', 'vendor', 'warehouse', 'product_master')];
router.post("/", authorize('goods_receipt_grn', 'create'), ...grnWriteSources(), createGRN);

// ==============================================
// GET ALL GRNS
// ==============================================
const grnReadSources = () => [authorize('purchase_orders', 'view'), authorize('suppliers', 'view'), authorize('warehouse_store', 'view'), authorize('products', 'view'), authorize('user_management', 'view'), requireCompanySourceScopes('grn', 'purchase_order', 'vendor', 'warehouse', 'product_master', 'user_directory')];
router.get("/", authorize('goods_receipt_grn', 'view'), ...grnReadSources(), getAllGRNs);

router.post("/:id/post", authorize('goods_receipt_grn', 'submit'), ...grnWriteSources(), authorize('inventory_stock', 'view'), requireCompanySourceScopes('inventory'), postGRN);
router.post("/:id/reverse", authorize('goods_receipt_grn', 'edit'), ...grnWriteSources(), authorize('inventory_stock', 'view'), requireCompanySourceScopes('inventory'), reverseGRN);

// ==============================================
// GET SINGLE GRN
// ==============================================
router.get("/:id", authorize('goods_receipt_grn', 'view'), ...grnReadSources(), getSingleGRN);

// ==============================================
// UPDATE GRN
// ==============================================
router.put("/:id", authorize('goods_receipt_grn', 'edit'), ...grnWriteSources(), updateGRN);

// ==============================================
// DELETE GRN
// ==============================================
router.delete("/:id", authorize('goods_receipt_grn', 'delete'), requireCompanySourceScopes('grn'), deleteGRN);

module.exports = router;
