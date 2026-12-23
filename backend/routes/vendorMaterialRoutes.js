const express = require("express");

const router = express.Router();
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/authorize');
const blockLegacyMaterialWrites = require("../middleware/blockLegacyMaterialWrites");



router.use(protect);

// =============================================
// IMPORT CONTROLLERS
// =============================================
const {
  createVendorMaterial,
  getAllVendorMaterials,
  getSingleVendorMaterial,
  getVendorsByMaterial,
  getMaterialsByVendor,
  updateVendorMaterial,
  deleteVendorMaterial,
} = require(
  "../controllers/vendorMaterial/vendorMaterialController"
);



// =============================================
// CREATE VENDOR-MATERIAL LINK
// =============================================
// POST /api/vendor-materials
router.post("/", authorize('suppliers', 'create'), blockLegacyMaterialWrites);



// =============================================
// GET ALL VENDOR-MATERIAL LINKS
// =============================================
// GET /api/vendor-materials
router.get("/", authorize('suppliers', 'view'), getAllVendorMaterials);



// =============================================
// GET VENDORS BY MATERIAL
// =============================================
// GET /api/vendor-materials/material/:materialId
router.get(
  "/material/:materialId",
  authorize('suppliers', 'view'), getVendorsByMaterial
);



// =============================================
// GET MATERIALS BY VENDOR
// =============================================
// GET /api/vendor-materials/vendor/:vendorId
router.get(
  "/vendor/:vendorId",
  authorize('suppliers', 'view'), getMaterialsByVendor
);



// =============================================
// GET SINGLE VENDOR-MATERIAL LINK
// =============================================
// GET /api/vendor-materials/:id
router.get("/:id", authorize('suppliers', 'view'), getSingleVendorMaterial);



// =============================================
// UPDATE VENDOR-MATERIAL LINK
// =============================================
// PUT /api/vendor-materials/:id
router.put("/:id", authorize('suppliers', 'edit'), blockLegacyMaterialWrites);



// =============================================
// DELETE VENDOR-MATERIAL LINK
// =============================================
// DELETE /api/vendor-materials/:id
router.delete("/:id", authorize('suppliers', 'delete'), blockLegacyMaterialWrites);



// =============================================
// EXPORT ROUTER
// =============================================
module.exports = router;
