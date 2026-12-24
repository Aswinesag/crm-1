const express = require('express');
const { protect } = require('../../middleware/auth');
const { authorize } = require('../../middleware/authorize');
const { requireCompanySourceScopes } = require('../../middleware/requireCompanySourceScopes');
const blockLegacyMaterialWrites = require('../../middleware/blockLegacyMaterialWrites');
const { createVendor, getAllVendors, getVendorById, updateVendor, deleteVendor } = require('../../controllers/vendor/vendorController');

const router = express.Router();
router.use(protect);
router.route('/').get(authorize('suppliers', 'view'), requireCompanySourceScopes('vendor'), getAllVendors).post(authorize('suppliers', 'create'), requireCompanySourceScopes('vendor'), createVendor);
router.route('/:id').get(authorize('suppliers', 'view'), requireCompanySourceScopes('vendor'), getVendorById).put(authorize('suppliers', 'edit'), authorize('suppliers', 'view'), requireCompanySourceScopes('vendor'), updateVendor).delete(authorize('suppliers', 'delete'), authorize('suppliers', 'view'), requireCompanySourceScopes('vendor'), deleteVendor);
router.put('/:vendorId/materials', authorize('suppliers', 'edit'), blockLegacyMaterialWrites);

module.exports = router;
