const express = require('express');
const { login, logout, getMe, forgotPassword, resetPassword } = require('../controllers/authController');
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/authorize');
const { effectivePermissions, permissionMatrix, readConfiguration, writeConfiguration } = require('../controllers/permissionController');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const router = express.Router();

router.post('/login', login);
// Retain the legacy method, but it must authenticate and revoke just like POST.
router.get('/logout', protect, logout);
router.post('/logout', protect, logout);
router.get('/me', protect, getMe);
router.get('/permissions', protect, effectivePermissions);
router.get('/permissions/matrix', protect, authorize('role_permission_settings', 'view'), requireCompanySourceScopes('user_directory'), permissionMatrix);
for (const [path, kind] of [['baseline', 'baseline'], ['overrides', 'overrides'], ['history', 'history'], ['audit', 'audit'], ['history/:version', 'version']]) router.get(`/permissions/config/${path}`, protect, authorize('role_permission_settings', 'view'), requireCompanySourceScopes('user_directory'), readConfiguration(kind));
for (const [path, kind] of [['update', 'update'], ['reset', 'reset'], ['rollback', 'rollback']]) router.post(`/permissions/config/${path}`, protect, authorize('role_permission_settings', 'edit'), requireCompanySourceScopes('user_directory'), writeConfiguration(kind));
router.post('/forgot-password',forgotPassword)
router.post('/reset-password/:id/:token',resetPassword)
 
module.exports = router;
