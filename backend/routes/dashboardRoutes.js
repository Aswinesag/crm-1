const express = require("express");
const { protect } = require("../middleware/auth");
const { authorize } = require("../middleware/authorize");
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const { resourceAccessProfile } = require('../services/resourceScopeService');
const scoped = require('../controllers/scopedInventoryReadController');

const router = express.Router();

const {
  getDashboardSummary, getRecentTransactions, getStockOverview, getTopMaterials, getMonthlyReport, getLowStockDashboardList
} = require("../controllers/dashboard/dashboardController");

router.get(
  "/summary",
  protect, authorize("inventory_stock", "view"), authorize("dashboard", "view"), authorize('products', 'view'), authorize('warehouse_store', 'view'),
  (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? next() : requireCompanySourceScopes('inventory', 'product_master', 'warehouse')(req, res, next),
  (req, res) => resourceAccessProfile(req.user) === 'personal' ? scoped.dashboardSummary(req, res) : getDashboardSummary(req, res)
);

router.get(
  "/recent-transactions",
  protect, authorize("inventory_stock", "view"), authorize("dashboard", "view"), authorize('products', 'view'), authorize('warehouse_store', 'view'),
  // The bounded projection contains no user-directory data. The company-wide
  // handler populates users and still requires the separate directory grant.
  (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? next() : authorize('user_management', 'view')(req, res, () => requireCompanySourceScopes('inventory', 'product_master', 'warehouse', 'user_directory')(req, res, next)),
  (req, res) => resourceAccessProfile(req.user) === 'personal' ? scoped.recentTransactions(req, res) : getRecentTransactions(req, res)
);

router.get(
  "/stock-overview",
  protect, authorize("inventory_stock", "view"), authorize("dashboard", "view"), authorize('products', 'view'),
  (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? authorize('warehouse_store', 'view')(req, res, next) : requireCompanySourceScopes('inventory', 'product_master')(req, res, next),
  (req, res) => resourceAccessProfile(req.user) === 'personal' ? scoped.stockOverview(req, res) : getStockOverview(req, res)
);

router.get(
  "/top-materials",
  protect, authorize("inventory_stock", "view"), authorize("dashboard", "view"), authorize('products', 'view'),
  (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? authorize('warehouse_store', 'view')(req, res, next) : requireCompanySourceScopes('inventory', 'product_master')(req, res, next),
  (req, res) => resourceAccessProfile(req.user) === 'personal' ? scoped.topMaterials(req, res) : getTopMaterials(req, res)
);

router.get(
  "/monthly-report",
  protect, authorize("inventory_stock", "view"), authorize("dashboard", "view"),
  (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? authorize('warehouse_store', 'view')(req, res, next) : requireCompanySourceScopes('inventory')(req, res, next),
  (req, res) => resourceAccessProfile(req.user) === 'personal' ? scoped.monthlyReport(req, res) : getMonthlyReport(req, res)
);

router.get(
  "/low-stock-list",
  protect, authorize("inventory_stock", "view"), authorize("dashboard", "view"), authorize('products', 'view'),
  (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? authorize('warehouse_store', 'view')(req, res, next) : requireCompanySourceScopes('inventory', 'product_master')(req, res, next),
  (req, res) => resourceAccessProfile(req.user) === 'personal' ? scoped.lowStockList(req, res) : getLowStockDashboardList(req, res)
);

module.exports = router;
