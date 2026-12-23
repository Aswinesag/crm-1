const express = require("express");
const { protect } = require("../middleware/auth");
const { authorize } = require("../middleware/authorize");
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const {
  createRazorpayOrder,
  verifyRazorpayPayment,
  reconcilePayment,
  recoverReservation,
  getPayments,
} = require("../controllers/paymentController");

const router = express.Router();

router.use(protect);
// Human-initiated payment actions are registry-authorized. The Razorpay
// webhook is registered separately in server.js and remains HMAC-authenticated.
const paymentSources = () => [authorize('invoices', 'view'), requireCompanySourceScopes('customer_payment', 'invoice', 'subscription', 'subscription_plan')];
router.post("/razorpay/order", authorize("customer_payments", "create"), ...paymentSources(), createRazorpayOrder);
router.post("/razorpay/verify", authorize("customer_payments", "submit"), ...paymentSources(), verifyRazorpayPayment);
router.post("/:id/reconcile", authorize("customer_payments", "approve"), ...paymentSources(), reconcilePayment);
router.post("/reservations/:invoiceId/recover", authorize("customer_payments", "approve"), ...paymentSources(), recoverReservation);
router.get("/", authorize("customer_payments", "view"), ...paymentSources(), getPayments);

module.exports = router;
