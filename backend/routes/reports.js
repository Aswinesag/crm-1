// routes/reports.js
const express = require('express');
const router = express.Router();
const reportController = require('../controllers/reportController');
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/authorize');

// Reports contain lead records, so each operation requires its report grant
// and the corresponding permission on the source records.
router.post('/preview', protect, authorize('reports', 'view'), authorize('leads', 'view'), reportController.getReportPreview);
const exportPermissions = [authorize('reports', 'view'), authorize('leads', 'view'), authorize('reports', 'export'), authorize('leads', 'export')];
router.post('/download/pdf', protect, ...exportPermissions, reportController.generatePDFReport);
router.post('/download/excel', protect, ...exportPermissions, reportController.generateExcelReport);

module.exports = router;
