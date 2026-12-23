const express = require("express");

const router =
  express.Router();
const { protect } = require('../../middleware/auth');
const { authorize } = require('../../middleware/authorize');
const blockLegacyMaterialWrites = require("../../middleware/blockLegacyMaterialWrites");

const {
  createStockIssue,
  getAllStockIssues,
  getStockIssueById,
} = require(
  "../../controllers/stockIssue/stockIssueController"
);

router.use(protect);

router.post(
  "/",
  authorize('inventory_stock', 'create'),
  blockLegacyMaterialWrites
);

router.get(
  "/",
  authorize('inventory_stock', 'view'),
  getAllStockIssues
);

router.get(
  "/:id",
  authorize('inventory_stock', 'view'),
  getStockIssueById
);

module.exports = router;
