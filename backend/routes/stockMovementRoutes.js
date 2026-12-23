const express = require("express");

const router = express.Router();

const {
  getAllStockMovements,
  getSingleStockMovement,
  getMovementsByMaterial,
} = require("../controllers/stockMovementController");

const { protect } = require("../middleware/auth");
const { authorize } = require('../middleware/authorize');

router.get(
  "/",
  protect,
  authorize('inventory_stock', 'view'),
  getAllStockMovements
);

router.get(
  "/:id",
  protect,
  authorize('inventory_stock', 'view'),
  getSingleStockMovement
);

router.get(
  "/material/:materialId",
  protect,
  authorize('inventory_stock', 'view'),
  getMovementsByMaterial
);

module.exports = router;
