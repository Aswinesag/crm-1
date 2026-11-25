const express = require("express");
const { protect, restrictTo } = require("../../middleware/auth");

const router = express.Router();
router.use(protect, restrictTo("Super Admin", "Admin"));

const {
  getERPSummary,
  getPurchaseSummary,
  getWarehouseSummary,
  getTopVendors
} = require(
  "../../controllers/dashboard/erpDashboardController"
);

router.get("/summary", getERPSummary);

router.get(
  "/purchase-summary",
  getPurchaseSummary
);

router.get(
  "/warehouse-summary",
  getWarehouseSummary
);

router.get(
  "/top-vendors",
  getTopVendors
);

module.exports = router;
