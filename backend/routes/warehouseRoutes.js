const express = require("express");

const router = express.Router();
const { protect } = require("../middleware/auth");
const { authorize } = require('../middleware/authorize');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const { resourceAccessProfile } = require('../services/resourceScopeService');
const { visibleWarehouses, visibleWarehouse, listMembers, grantMembership, revokeMembership } = require('../controllers/warehouseMembershipController');
const items = require('../controllers/warehouseItemAssignmentController');
const reconciliation = require('../controllers/warehouseInventoryReconciliationController');

const {
  createWarehouse,updateWarehouse,deleteWarehouse,
} = require("../controllers/warehouseController");

router.use(protect);

// Existing roles keep their established company-scope policy. Newly enabled
// personal roles can only reach the explicitly scoped read controllers.
const companyWarehouse = requireCompanySourceScopes('warehouse');
const warehouseReadScope = (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? next() : companyWarehouse(req, res, next);
warehouseReadScope.sourceScopes = Object.freeze(['warehouse']);
const manageMembership = [authorize('warehouse_store', 'assign'), authorize('user_management', 'edit'), requireCompanySourceScopes('warehouse', 'user_directory')];
// Assignment management is company-scoped and requires both existing source
// views; creating or changing the relation additionally requires both assign
// actions. Warehouse membership alone never grants management authority.
const itemRead = [authorize('warehouse_store', 'view'), authorize('products', 'view'), authorize('product_categories', 'view'), requireCompanySourceScopes('warehouse', 'product_master', 'product_categories')];
const itemManage = [authorize('warehouse_store', 'assign'), authorize('products', 'assign'), ...itemRead];

router.post("/", authorize('warehouse_store', 'create'), requireCompanySourceScopes('warehouse'), createWarehouse);

router.get("/", authorize('warehouse_store', 'view'), warehouseReadScope, visibleWarehouses);

router.get('/:id/items', ...itemRead, items.list);
router.get('/:id/items/reconciliation', ...itemRead, reconciliation.list);
router.get('/:id/items/:itemType/:itemId', ...itemRead, items.get);
router.post('/:id/items', ...itemManage, items.create);
router.patch('/:id/items/:itemType/:itemId/deactivate', ...itemManage, items.deactivate);
router.patch('/:id/items/:itemType/:itemId/reactivate', ...itemManage, items.reactivate);

router.get("/:id/members", authorize('warehouse_store', 'view'), authorize('user_management', 'view'), ...manageMembership, listMembers);
router.put("/:id/members/:userId", ...manageMembership, grantMembership);
router.delete("/:id/members/:userId", ...manageMembership, revokeMembership);
router.get("/:id", authorize('warehouse_store', 'view'), warehouseReadScope, visibleWarehouse);

router.put("/:id", authorize('warehouse_store', 'edit'), authorize('warehouse_store', 'view'), requireCompanySourceScopes('warehouse'), updateWarehouse);

router.delete("/:id", authorize('warehouse_store', 'delete'), authorize('warehouse_store', 'view'), requireCompanySourceScopes('warehouse'), deleteWarehouse);

module.exports = router;
