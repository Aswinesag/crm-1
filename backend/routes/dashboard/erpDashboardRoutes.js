const express = require("express");
const { protect } = require("../../middleware/auth");
const { authorize } = require("../../middleware/authorize");
const { requireCompanySourceScopes } = require('../../middleware/requireCompanySourceScopes');
const { resourceAccessProfile } = require('../../services/resourceScopeService');
const { warehouseSummary } = require('../../controllers/scopedInventoryReadController');

const router = express.Router();
router.use(protect, authorize("dashboard", "view"));

const {
  getERPSummary,
  getPurchaseSummary,
  getWarehouseSummary,
  getTopVendors
} = require(
  "../../controllers/dashboard/erpDashboardController"
);

router.get("/summary", authorize("products", "view"), authorize("product_categories", "view"), authorize("inventory_stock", "view"), authorize("suppliers", "view"), authorize("warehouse_store", "view"), authorize("purchase_orders", "view"), requireCompanySourceScopes('product_master', 'inventory', 'vendor', 'warehouse', 'purchase_order'), getERPSummary);

router.get(
  "/purchase-summary",
  authorize("purchase_requests", "view"),
  authorize("purchase_orders", "view"),
  requireCompanySourceScopes('purchase_request', 'purchase_order'),
  getPurchaseSummary
);

router.get(
  "/warehouse-summary",
  authorize("inventory_stock", "view"),
  authorize("warehouse_store", "view"),
  (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? next() : requireCompanySourceScopes('inventory', 'warehouse')(req, res, next),
  (req, res) => resourceAccessProfile(req.user) === 'personal' ? warehouseSummary(req, res) : getWarehouseSummary(req, res)
);

router.get(
  "/top-vendors",
  authorize("suppliers", "view"),
  authorize("purchase_orders", "view"),
  requireCompanySourceScopes('vendor', 'purchase_order'),
  getTopVendors
);

module.exports = router;
