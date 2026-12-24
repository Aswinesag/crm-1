const router = require("express").Router();
const { protect } = require("../middleware/auth");
const { authorize } = require('../middleware/authorize');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const controller = require("../controllers/inventoryController");
const mongoose = require('mongoose');
const { models } = require('../services/canonicalInventoryService');
const { resourceAccessProfile } = require('../services/resourceScopeService');
const { scopedTransfer } = require('../services/warehouseScopedTransfer');
const scopedReads = require('../controllers/scopedInventoryReadController');
const { scopedMutation } = require('../services/warehouseScopedMutation');

router.use(protect);
const validateFilters = (req, res, next) => {
  if ((req.query.warehouse !== undefined && !mongoose.isObjectIdOrHexString(req.query.warehouse))
    || (req.query.itemType !== undefined && (typeof req.query.itemType !== 'string' || !Object.hasOwn(models, req.query.itemType)))) {
    return res.status(400).json({ success: false, message: 'Invalid inventory filter' });
  }
  return next();
};
const overviewScope = (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? next() : requireCompanySourceScopes('inventory', 'product_master', 'product_categories', 'warehouse')(req, res, next);
overviewScope.sourceScopes = Object.freeze(['inventory', 'product_master', 'product_categories', 'warehouse']);
router.get("/", authorize('inventory_stock', 'view'), authorize('products', 'view'), authorize('product_categories', 'view'), authorize('warehouse_store', 'view'), overviewScope, validateFilters, (req, res) => resourceAccessProfile(req.user) === 'personal' ? scopedReads.overview(req, res) : controller.getInventory(req, res));
const scopedReadSources = () => [authorize('products', 'view'), authorize('product_categories', 'view'), authorize('warehouse_store', 'view'), overviewScope];
router.get('/assignment-options', authorize('inventory_stock', 'view'), authorize('products', 'view'), authorize('product_categories', 'view'), authorize('warehouse_store', 'view'), (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? next() : res.status(403).json({ success: false, message: 'Resource scope unavailable' }), scopedReads.assignmentChoices);
const scopedUserRead = (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? next() : authorize('user_management', 'view')(req, res, () => requireCompanySourceScopes('user_directory')(req, res, next));
scopedUserRead.sourceScopes = Object.freeze(['user_directory']);
router.get('/transactions', authorize('inventory_stock', 'view'), ...scopedReadSources(), scopedUserRead, validateFilters, (req, res) => resourceAccessProfile(req.user) === 'personal' ? scopedReads.transactions(req, res) : controller.getTransactions(req, res));
router.get('/transactions/:id', authorize('inventory_stock', 'view'), ...scopedReadSources(), scopedUserRead, (req, res) => resourceAccessProfile(req.user) === 'personal' ? scopedReads.transactions(req, res) : controller.getTransaction(req, res));
router.get('/audits', authorize('stock_adjustment', 'view'), ...scopedReadSources(), scopedUserRead, (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? authorize('inventory_stock', 'view')(req, res, next) : next(), (req, res) => resourceAccessProfile(req.user) === 'personal' ? scopedReads.audits(req, res) : controller.getAudits(req, res));
router.get('/reorder-alerts', authorize('inventory_stock', 'view'), ...scopedReadSources(), validateFilters, (req, res) => resourceAccessProfile(req.user) === 'personal' ? scopedReads.reorder(req, res) : controller.getReorderAlerts(req, res));
router.get("/warehouse/:warehouseId", authorize('inventory_stock', 'view'), ...scopedReadSources(), (req, res) => resourceAccessProfile(req.user) === 'personal' ? scopedReads.details(req, res) : controller.getInventoryByWarehouse(req, res));
router.get("/:itemType/:itemId", authorize('inventory_stock', 'view'), ...scopedReadSources(), (req, res) => resourceAccessProfile(req.user) === 'personal' ? scopedReads.details(req, res) : controller.getInventoryByItem(req, res));
const mutationScope = (moduleKey) => {
  const middleware = (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? authorize(moduleKey, 'view')(req, res, () => authorize('inventory_stock', 'view')(req, res, next)) : requireCompanySourceScopes('inventory', 'product_master', 'product_categories', 'warehouse')(req, res, next);
  middleware.sourceScopes = Object.freeze(['inventory', 'product_master', 'product_categories', 'warehouse']); return middleware;
};
const mutation = (operation, legacy) => async (req, res) => {
  if (resourceAccessProfile(req.user) !== 'personal') return legacy(req, res);
  if (Object.keys(req.query).length) return res.status(400).json({ success: false, message: 'Inventory filters are not supported' });
  try { return res.status(201).json({ success: true, data: await scopedMutation(operation, req.body, req.user, req.auth?.sessionVersion) }); }
  catch (error) { const status = error?.code === 11000 ? 409 : error?.statusCode || 503; return res.status(status).json({ success: false, message: error?.statusCode ? error.message : status === 409 ? 'Concurrent inventory conflict; retry with the same request ID' : 'Inventory operation unavailable' }); }
};
const mutationSources = (moduleKey) => [authorize('products', 'view'), authorize('product_categories', 'view'), authorize('warehouse_store', 'view'), mutationScope(moduleKey)];
router.post('/stock-in', authorize('inventory_stock', 'create'), ...mutationSources('inventory_stock'), mutation('stockIn', controller.stockIn));
router.post('/stock-out', authorize('inventory_stock', 'create'), ...mutationSources('inventory_stock'), mutation('stockOut', controller.stockOut));
const transferScope = (req, res, next) => resourceAccessProfile(req.user) === 'personal' ? authorize('stock_transfer', 'view')(req, res, () => authorize('inventory_stock', 'view')(req, res, next)) : requireCompanySourceScopes('inventory', 'product_master', 'product_categories', 'warehouse')(req, res, next);
transferScope.sourceScopes = Object.freeze(['inventory', 'product_master', 'product_categories', 'warehouse']);
router.post('/transfer', authorize('stock_transfer', 'create'), authorize('products', 'view'), authorize('product_categories', 'view'), authorize('warehouse_store', 'view'), transferScope, async (req, res) => {
  const companyWide = resourceAccessProfile(req.user) !== 'personal';
  if (!companyWide && Object.keys(req.query).length) return res.status(400).json({ success: false, message: 'Transfer filters are not supported' });
  try { const data = await scopedTransfer(req.body, req.user, req.auth?.sessionVersion, { companyWide }); return res.status(201).json({ success: true, data }); }
  catch (error) { const status = error?.code === 11000 ? 409 : error?.statusCode || 503; return res.status(status).json({ success: false, message: error?.statusCode ? error.message : status === 409 ? 'Concurrent inventory conflict; retry with the same request ID' : 'Transfer unavailable' }); }
});
router.post('/audit', authorize('stock_adjustment', 'create'), ...mutationSources('stock_adjustment'), mutation('audit', controller.audit));
module.exports = router;
