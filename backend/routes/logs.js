const express = require('express');
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/authorize');
const { getLogs , markAllLogsAsRead } = require('../controllers/logController');
const router = express.Router();

router.use(protect);
router.get('/', authorize('audit_log', 'view'), getLogs);
router.put('/mark-all-read', authorize('audit_log', 'edit'), markAllLogsAsRead);

module.exports = router;
