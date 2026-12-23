const express = require("express");

const router = express.Router();
const { protect } = require("../middleware/auth");
const { authorize } = require('../middleware/authorize');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const { createNoSelfApproval, createWorkflowAuthorize, statusAction } = require('../middleware/authorizeWorkflow');
const PurchaseOrder = require('../models/PurchaseOrder');

const {
  createPurchaseOrder,
  getAllPurchaseOrders,
  getSinglePurchaseOrder,
  updatePOStatus,
} = require(
  "../controllers/purchaseOrder/purchaseOrderController"
);

router.use(protect);

const authorizeStatus = createWorkflowAuthorize()('purchase_orders', statusAction({
  APPROVED: 'approve',
  SENT: 'submit',
  DRAFT: 'edit',
  CANCELLED: 'edit',
}));
const preventSelfApproval = createNoSelfApproval({
  Model: PurchaseOrder,
  actorField: 'createdBy',
  shouldCheck: (req) => String(req.body?.status || '').trim().toUpperCase() === 'APPROVED',
});



// CREATE PO
router.post("/", authorize('purchase_orders', 'create'), authorize('suppliers', 'view'), authorize('warehouse_store', 'view'), authorize('products', 'view'), requireCompanySourceScopes('purchase_order', 'vendor', 'warehouse', 'product_master'), createPurchaseOrder);



// GET ALL PO
const poReadSources = () => [authorize('suppliers', 'view'), authorize('warehouse_store', 'view'), authorize('products', 'view'), authorize('purchase_requests', 'view'), requireCompanySourceScopes('purchase_order', 'vendor', 'warehouse', 'product_master', 'purchase_request')];
router.get("/", authorize('purchase_orders', 'view'), ...poReadSources(), getAllPurchaseOrders);



// GET SINGLE PO
router.get("/:id", authorize('purchase_orders', 'view'), ...poReadSources(), getSinglePurchaseOrder);



// UPDATE STATUS
router.put("/:id/status", authorizeStatus, authorize('supplier_bills', 'view'), requireCompanySourceScopes('purchase_order', 'supplier_bill'), preventSelfApproval, updatePOStatus);



module.exports = router;
