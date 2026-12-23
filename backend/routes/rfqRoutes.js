const express = require("express");

const router = express.Router();

const {
  createRFQ,
  getAllRFQs,
  getSingleRFQ,
  sendRFQ,
  submitQuotation,
  closeRFQ,
  getRFQById,
  createPurchaseOrder,
} = require("../controllers/rfq/rfqController");
const { protect } = require("../middleware/auth");
const { authorize } = require('../middleware/authorize');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');

router.use(protect);



// CREATE RFQ
const rfqWriteSources = () => [authorize('suppliers', 'view'), authorize('products', 'view'), requireCompanySourceScopes('rfq', 'purchase_request', 'vendor', 'product_master')];
router.post("/", authorize('purchase_requests', 'create'), ...rfqWriteSources(), createRFQ);



// GET ALL RFQs
const rfqReadSources = () => [authorize('suppliers', 'view'), authorize('products', 'view'), authorize('user_management', 'view'), requireCompanySourceScopes('rfq', 'purchase_request', 'vendor', 'product_master', 'user_directory')];
router.get("/", authorize('purchase_requests', 'view'), ...rfqReadSources(), getAllRFQs);



// GET SINGLE RFQ
router.get("/:id", authorize('purchase_requests', 'view'), ...rfqReadSources(), getSingleRFQ);



// SEND RFQ
router.put("/:id/send", authorize('purchase_requests', 'submit'), ...rfqWriteSources(), sendRFQ);



// SUBMIT QUOTATION
router.put("/:id/quotation", authorize('purchase_requests', 'submit'), ...rfqWriteSources(), submitQuotation);



// CLOSE RFQ
router.put("/:id/close", authorize('purchase_requests', 'edit'), ...rfqWriteSources(), closeRFQ);
// Conversion creates a draft. A different user must approve it separately.
router.post("/:id/purchase-order", authorize('purchase_orders', 'create'), authorize('purchase_requests', 'view'), authorize('suppliers', 'view'), authorize('products', 'view'), authorize('warehouse_store', 'view'), requireCompanySourceScopes('purchase_order', 'rfq', 'purchase_request', 'vendor', 'product_master', 'warehouse'), createPurchaseOrder);

module.exports = router;
