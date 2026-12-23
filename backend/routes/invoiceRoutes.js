const express = require("express");
const { protect } = require("../middleware/auth");
const { authorize } = require("../middleware/authorize");
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const { createInvoice, getInvoices, getInvoice, updateInvoice, deleteInvoice } = require("../controllers/invoiceController");

const router = express.Router();
router.use(protect);
router.route("/").post(authorize("invoices", "create"), requireCompanySourceScopes('invoice'), createInvoice).get(authorize("invoices", "view"), authorize('customer_payments', 'view'), requireCompanySourceScopes('invoice', 'customer_payment', 'subscription', 'subscription_plan'), getInvoices);
router.route("/:id").get(authorize("invoices", "view"), authorize('customer_payments', 'view'), requireCompanySourceScopes('invoice', 'customer_payment', 'subscription', 'subscription_plan'), getInvoice).put(authorize("invoices", "edit"), authorize('customer_payments', 'view'), requireCompanySourceScopes('invoice', 'customer_payment', 'subscription', 'subscription_plan'), updateInvoice).delete(authorize("invoices", "delete"), authorize('customer_payments', 'view'), requireCompanySourceScopes('invoice', 'customer_payment', 'subscription', 'subscription_plan'), deleteInvoice);

module.exports = router;
