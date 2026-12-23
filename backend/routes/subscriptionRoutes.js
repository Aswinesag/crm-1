const router = require("express").Router();
const { protect } = require("../middleware/auth");
const { authorize } = require("../middleware/authorize");
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const c = require("../controllers/subscriptionController");
router.use(protect);
router.route("/plans").get(authorize("customer_payments", "view"), requireCompanySourceScopes('subscription_plan'), c.getPlans).post(authorize("customer_payments", "create"), requireCompanySourceScopes('subscription_plan'), c.createPlan);
router.get("/reminders", authorize("customer_payments", "view"), authorize('invoices', 'view'), requireCompanySourceScopes('subscription_reminder', 'subscription', 'invoice'), c.listReminders);
router.post("/reminders/run", authorize("customer_payments", "submit"), authorize('invoices', 'view'), requireCompanySourceScopes('subscription_reminder', 'subscription', 'invoice'), c.runReminders);
router.get("/", authorize("customer_payments", "view"), authorize('invoices', 'view'), requireCompanySourceScopes('subscription', 'subscription_plan', 'invoice'), c.listSubscriptions);
// Both operations create a subscription payment obligation and its canonical
// invoice in one transaction, so both explicit grants are required.
router.post("/purchase", authorize("customer_payments", "create"), authorize("invoices", "create"), requireCompanySourceScopes('subscription', 'subscription_plan', 'invoice'), c.purchase);
router.post("/:id/renew", authorize("customer_payments", "create"), authorize("invoices", "create"), authorize('invoices', 'view'), requireCompanySourceScopes('subscription', 'subscription_plan', 'invoice'), c.renew);
module.exports = router;
