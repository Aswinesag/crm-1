const express = require("express");

const router = express.Router();
const { protect } = require("../middleware/auth");
const { authorize } = require('../middleware/authorize');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const { resourceAccessProfile } = require('../services/resourceScopeService');
const { visibleWarehouses, visibleWarehouse, listMembers, grantMembership, revokeMembership } = require('../controllers/warehouseMembershipController');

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

router.post("/", authorize('warehouse_store', 'create'), requireCompanySourceScopes('warehouse'), createWarehouse);

router.get("/", authorize('warehouse_store', 'view'), warehouseReadScope, visibleWarehouses);

router.get("/:id/members", authorize('warehouse_store', 'view'), authorize('user_management', 'view'), ...manageMembership, listMembers);
router.put("/:id/members/:userId", ...manageMembership, grantMembership);
router.delete("/:id/members/:userId", ...manageMembership, revokeMembership);
router.get("/:id", authorize('warehouse_store', 'view'), warehouseReadScope, visibleWarehouse);

router.put("/:id", authorize('warehouse_store', 'edit'), requireCompanySourceScopes('warehouse'), updateWarehouse);

router.delete("/:id", authorize('warehouse_store', 'delete'), requireCompanySourceScopes('warehouse'), deleteWarehouse);

module.exports = router;
