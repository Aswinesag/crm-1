const router = require("express").Router();
const { protect } = require("../middleware/auth");
const { authorize } = require('../middleware/authorize');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const controllers = require("../controllers/productSettingsController");
const { resolveScopePolicy } = require('../services/resourceScopeService');
const { settingList } = require('../controllers/warehouseProductReferenceController');

const referenceScope = (req, res, next) => resolveScopePolicy(req.user, 'product_categories').policy === 'company_wide' ? next() : authorize('products', 'view')(req, res, () => authorize('inventory_stock', 'view')(req, res, () => authorize('warehouse_store', 'view')(req, res, next)));
referenceScope.sourceScopes = Object.freeze(['product_categories']);

router.use(protect);

for (const [path, controller] of [
  ["/categories", controllers.category],
  ["/subcategories", controllers.subcategory],
  ["/brands", controllers.brand],
  ["/units", controllers.unit],
  ["/hsn-codes", controllers.hsn],
]) {
  router.route(path).get(authorize('product_categories', 'view'), referenceScope, (req, res) => resolveScopePolicy(req.user, 'product_categories').policy === 'company_wide' ? controller.list(req, res) : settingList(path)(req, res)).post(authorize('product_categories', 'create'), requireCompanySourceScopes('product_categories'), controller.create);
  router.route(path).get(authorize('product_categories', 'view'), referenceScope, (req, res) => resolveScopePolicy(req.user, 'product_categories').policy === 'company_wide' ? controller.list(req, res) : settingList(path)(req, res)).post(authorize('product_categories', 'create'), authorize('product_categories', 'view'), requireCompanySourceScopes('product_categories'), controller.create);
  router.route(`${path}/:id`).get(authorize('product_categories', 'view'), requireCompanySourceScopes('product_categories'), controller.get).put(authorize('product_categories', 'edit'), authorize('product_categories', 'view'), requireCompanySourceScopes('product_categories'), controller.update).delete(authorize('product_categories', 'delete'), authorize('product_categories', 'view'), requireCompanySourceScopes('product_categories'), controller.remove);
}

module.exports = router;
