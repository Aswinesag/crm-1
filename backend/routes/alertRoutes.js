const express = require("express");
const { protect } = require("../middleware/auth");
const { authorize } = require("../middleware/authorize");
const router = express.Router();

const {
  getLowStockMaterials,
} = require("../controllers/lowStockAlertController");

router.get("/low-stock", protect, authorize("inventory_stock", "view"), getLowStockMaterials);

module.exports = router;
