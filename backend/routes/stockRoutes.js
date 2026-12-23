const express = require("express");

const router = express.Router();
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/authorize');
const blockLegacyMaterialWrites = require("../middleware/blockLegacyMaterialWrites");

const {
  stockInMaterial,
} = require("../controllers/stockController");
const {
  stockOutMaterial,
} = require("../controllers/stockOutMaterial");

const {
  getStockTransactions,
} = require("../controllers/stockTransactionController");

router.use(protect);

router.post("/in", authorize('inventory_stock', 'create'), blockLegacyMaterialWrites);

router.post("/out", authorize('inventory_stock', 'create'), blockLegacyMaterialWrites);

router.get("/transactions", authorize('inventory_stock', 'view'), getStockTransactions);

module.exports = router;
