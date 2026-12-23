const router = require("express").Router();
const { protect } = require("../middleware/auth");
const { authorize } = require('../middleware/authorize');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const controllers = require("../controllers/productMasterController");
const { resolveScopePolicy } = require('../services/resourceScopeService');
const { productList } = require('../controllers/warehouseProductReferenceController');

const referenceScope = (req, res, next) => resolveScopePolicy(req.user, 'product_master').policy === 'company_wide' ? next() : authorize('inventory_stock', 'view')(req, res, () => authorize('warehouse_store', 'view')(req, res, next));
referenceScope.sourceScopes = Object.freeze(['product_master', 'product_categories']);

router.use(protect);
for (const [path, controller] of [["/products", controllers.product], ["/raw-materials", controllers.rawMaterial], ["/components", controllers.component]]) {
  router.route(path).get(authorize('products', 'view'), authorize('product_categories', 'view'), referenceScope, (req, res) => resolveScopePolicy(req.user, 'product_master').policy === 'company_wide' ? controller.list(req, res) : productList(path)(req, res)).post(authorize('products', 'create'), authorize('product_categories', 'view'), requireCompanySourceScopes('product_master', 'product_categories'), controller.create);
  router.route(`${path}/:id`).get(authorize('products', 'view'), authorize('product_categories', 'view'), requireCompanySourceScopes('product_master', 'product_categories'), controller.get).put(authorize('products', 'edit'), authorize('product_categories', 'view'), requireCompanySourceScopes('product_master', 'product_categories'), controller.update).delete(authorize('products', 'delete'), requireCompanySourceScopes('product_master'), controller.remove);
  router.patch(`${path}/:id/status`, authorize('products', 'edit'), requireCompanySourceScopes('product_master'), controller.changeStatus);
}
module.exports = router;
