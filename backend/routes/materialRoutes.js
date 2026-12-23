const express = require("express");

const {
    createMaterial,
    getAllMaterials,
    updateMaterial,
    deleteMaterial,
    getSingleMaterial,
    searchMaterials
} = require("../controllers/materialController");


const router = express.Router();
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/authorize');
const blockLegacyMaterialWrites = require("../middleware/blockLegacyMaterialWrites");

router.use(protect);

router.post("/", authorize('products', 'create'), blockLegacyMaterialWrites);

router.get("/", authorize('products', 'view'), getAllMaterials);

router.get("/search", authorize('products', 'view'), searchMaterials);

// GET SINGLE
router.get("/:id", authorize('products', 'view'), getSingleMaterial);

// UPDATE MATERIAL

router.put("/:id", authorize('products', 'edit'), blockLegacyMaterialWrites);


router.delete("/:id", authorize('products', 'delete'), blockLegacyMaterialWrites);

module.exports = router;
