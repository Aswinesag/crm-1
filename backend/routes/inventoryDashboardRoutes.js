const express = require("express");
const { protect, restrictTo } = require("../middleware/auth");

const router = express.Router();
router.use(protect, restrictTo("Super Admin", "Admin"));

const {
  getInventoryDashboard
} = require(
  "../controllers/dashboard/inventoryDashboardController"
);

router.get(
  "/inventory",
  getInventoryDashboard
);

module.exports = router;
