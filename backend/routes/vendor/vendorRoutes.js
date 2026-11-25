const express = require('express');
const { protect, restrictTo } = require('../../middleware/auth');
const blockLegacyMaterialWrites = require('../../middleware/blockLegacyMaterialWrites');
const { createVendor, getAllVendors, getVendorById, updateVendor, deleteVendor } = require('../../controllers/vendor/vendorController');

const router = express.Router();
router.use(protect, restrictTo('Super Admin', 'Admin', 'Coordinator'));
router.route('/').get(getAllVendors).post(createVendor);
router.route('/:id').get(getVendorById).put(updateVendor).delete(restrictTo('Super Admin', 'Admin'), deleteVendor);
router.put('/:vendorId/materials', blockLegacyMaterialWrites);

module.exports = router;
