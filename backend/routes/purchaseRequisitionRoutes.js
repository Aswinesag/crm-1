const express = require("express");

const router = express.Router();

const {
  createPurchaseRequisition,
  getAllPurchaseRequisitions,
  getSinglePurchaseRequisition,
  getOwnPurchaseRequisitions,
  getOwnPurchaseRequisition,
  updatePurchaseRequisitionStatus,
  convertToRFQ,
} = require(
  "../controllers/purchaseRequisition/purchaseRequisitionController"
);
const { protect } = require("../middleware/auth");
const { authorize } = require('../middleware/authorize');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const { createConditionalAuthorize, createNoSelfApproval, createWorkflowAuthorize, statusAction } = require('../middleware/authorizeWorkflow');
const PurchaseRequisition = require('../models/PurchaseRequisition');
const { resolveScopePolicy } = require('../services/resourceScopeService');

router.use(protect);

const authorizeStatus = createWorkflowAuthorize()('purchase_requests', statusAction({
  PENDING: 'submit',
  APPROVED: 'approve',
  REJECTED: 'approve',
  CANCELLED: 'edit',
}));
const preventSelfApproval = createNoSelfApproval({
  Model: PurchaseRequisition,
  actorField: 'requestedBy',
  shouldCheck: (req) => ['APPROVED', 'REJECTED'].includes(String(req.body?.status || '').trim().toUpperCase()),
});



// CREATE PR
router.post("/", authorize('purchase_requests', 'create'), createConditionalAuthorize()('purchase_requests', 'submit', (req) => req.body?.status !== 'DRAFT'), authorize('products', 'view'), requireCompanySourceScopes('purchase_request', 'product_master'), createPurchaseRequisition);



// GET ALL PRs
const companyRead = requireCompanySourceScopes('purchase_request', 'product_master', 'user_directory');
const prReadScope = (req, res, next) => resolveScopePolicy(req.user, 'purchase_request').policy === 'company_wide' ? companyRead(req, res, next) : next();
prReadScope.sourceScopes = Object.freeze(['purchase_request', 'product_master', 'user_directory']);
const isCompany = (req) => resolveScopePolicy(req.user, 'purchase_request').policy === 'company_wide';
const prReadSources = () => [authorize('products', 'view'), authorize('user_management', 'view'), prReadScope];
router.get("/", authorize('purchase_requests', 'view'), ...prReadSources(), (req, res) => isCompany(req) ? getAllPurchaseRequisitions(req, res) : getOwnPurchaseRequisitions(req, res));



// GET SINGLE PR
router.get("/:id", authorize('purchase_requests', 'view'), ...prReadSources(), (req, res) => isCompany(req) ? getSinglePurchaseRequisition(req, res) : getOwnPurchaseRequisition(req, res));



// UPDATE STATUS
router.put(
  "/:id/status",
  authorizeStatus,
  requireCompanySourceScopes('purchase_request'),
  preventSelfApproval,
  updatePurchaseRequisitionStatus
);
// This endpoint creates the same RFQ resource as /api/rfqs; use the same
// create decision so neither alternate route becomes a permission bypass.
router.post("/:id/rfq", authorize('purchase_requests', 'create'), authorize('suppliers', 'view'), authorize('products', 'view'), requireCompanySourceScopes('purchase_request', 'rfq', 'vendor', 'product_master'), convertToRFQ);

module.exports = router;
