const express = require("express");
const { protect } = require("../middleware/auth");
const { authorize } = require("../middleware/authorize");
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');

const router = express.Router();
router.use(protect, authorize("inventory_stock", "view"), authorize("dashboard", "view"), authorize("products", "view"), authorize("warehouse_store", "view"), authorize("goods_receipt_grn", "view"), authorize("purchase_orders", "view"));

const {
  getInventoryDashboard
} = require(
  "../controllers/dashboard/inventoryDashboardController"
);

router.get(
  "/inventory",
  requireCompanySourceScopes('inventory', 'product_master', 'warehouse', 'grn', 'purchase_order'),
  getInventoryDashboard
);

module.exports = router;
