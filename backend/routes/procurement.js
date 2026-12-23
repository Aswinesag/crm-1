const express = require('express');
const {autoGeneratePR,getAllPR,approvePR} = require('../controllers/procurementController.js');
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/authorize');


const router = express.Router();
const blockLegacyMaterialWrites = require("../middleware/blockLegacyMaterialWrites");


// AUTO GENERATE PR

router.get(
    "/auto-pr",
    protect,
    authorize('purchase_requests', 'create'),
    blockLegacyMaterialWrites
);


// GET ALL PR

router.get(
    "/all-pr",
    protect,
    authorize('purchase_requests', 'view'),
    getAllPR
);


// APPROVE PR

router.put(
    "/approve-pr/:id",
    protect,
    authorize('purchase_requests', 'approve'),
    approvePR
);

module.exports = router;
