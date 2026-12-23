const mongoose = require("mongoose");
const Payment = require("../models/Payment");
const Invoice = require("../models/Invoice");
const { checkoutSignatureMatches } = require("../utils/razorpaySignatures");
const { finalizeSuccessfulPayment, reconcilePaymentAttempt, publicPayment } = require("../services/paymentReconciliationService");
const { getRazorpayClient } = require("../services/razorpayClient");

const MAX_PAGE_SIZE = 100;
const cleanText = (value, maxLength) =>
  String(value || "").trim().replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maxLength);

const reservationService = require("../services/paymentReservationService");

const orderResponse = ({ invoice, payment }) => ({
  keyId: process.env.RAZORPAY_KEY_ID,
  orderId: payment.razorpayOrderId,
  amount: payment.amountPaise,
  currency: payment.currency,
  invoiceId: String(invoice._id),
  invoiceNumber: payment.invoiceNumber,
  customerName: payment.customerName,
  customerEmail: payment.customerEmail,
  customerContact: payment.customerContact,
});

const createRazorpayOrder = async (req, res) => {
  if (!req.body || Object.keys(req.body).some((key) => key !== "invoiceId") || !mongoose.isObjectIdOrHexString(req.body.invoiceId)) {
    return res.status(400).json({ success: false, message: "Only a valid invoiceId is accepted" });
  }
  let reserved;
  try {
    reserved = await reservationService.reserve(req.body.invoiceId, req.user._id);
    if (reserved.existing) return res.status(200).json({ success: true, data: orderResponse(reserved), idempotent: true });
    const { invoice, reservation } = reserved;
    const order = await getRazorpayClient().orders.create({
      amount: reservation.amountPaise, currency: reservation.currency, receipt: reservation.receipt,
      notes: { invoiceId: String(invoice._id), invoiceNumber: invoice.invoiceNumber },
    });
    const attached = await reservationService.attach(invoice._id, reservation.attemptId, order, req.user._id);
    return res.status(201).json({ success: true, data: orderResponse(attached) });
  } catch (error) {
    if (reserved?.reservation) {
      try { await reservationService.markUncertain(reserved.invoice._id, reserved.reservation.attemptId); }
      catch (markError) { console.error("Unable to mark reservation uncertain", { message: markError.message }); }
    }
    const status = error.statusCode || 503;
    console.error("Payment order unavailable", { message: error.message });
    return res.status(status).json({ success: false, message: status < 500 ? error.message : "Payment outcome may be uncertain. Do not retry without reconciliation." });
  }
};

// Receipt search can return containing matches and paginated results. Inspect
// every page within a bounded limit and never treat no match as proof of absence.
const discoverOrderId = async (client, receipt) => {
  const matches = [];
  for (let page = 0; page < 10; page++) {
    const response = await client.orders.all({ receipt, count: 100, skip: page * 100 });
    if (!Array.isArray(response?.items)) throw Object.assign(new Error("Provider order search is unavailable"), { statusCode: 503 });
    for (const item of response.items) if (item?.receipt === receipt && typeof item.id === "string") matches.push(item.id);
    if (matches.length > 1) throw Object.assign(new Error("Provider receipt search is ambiguous"), { statusCode: 409 });
    if (response.items.length < 100) {
      if (matches.length !== 1) throw Object.assign(new Error("Provider order not established; reservation remains blocked"), { statusCode: 503 });
      return matches[0];
    }
  }
  throw Object.assign(new Error("Provider order search exceeded the safe page limit"), { statusCode: 503 });
};

// Fetching and matching a provider order cannot prove an absent order, so it
// never releases a lock.
const recoverReservation = async (req, res) => {
  const body = req.body;
  const knownOrder = body && Object.keys(body).length === 1 && typeof body.orderId === "string" && /^order_[A-Za-z0-9]+$/.test(body.orderId);
  const discover = body && Object.keys(body).length === 1 && body.discoverByReceipt === true;
  if (!mongoose.isObjectIdOrHexString(req.params.invoiceId) || (!knownOrder && !discover)) {
    return res.status(400).json({ success: false, message: "A valid invoice ID and either provider order ID or receipt discovery are required" });
  }
  try {
    const invoice = await Invoice.findById(req.params.invoiceId);
    if (!invoice || !invoice.paymentReservation) return res.status(404).json({ success: false, message: "Payment reservation not found" });
    const client = getRazorpayClient();
    const orderId = discover ? await discoverOrderId(client, invoice.paymentReservation.receipt) : body.orderId;
    if (!/^order_[A-Za-z0-9]+$/.test(orderId)) return res.status(409).json({ success: false, message: "Provider order identity is invalid" });
    const order = await client.orders.fetch(orderId);
    if (!order || order.id !== orderId) return res.status(409).json({ success: false, message: "Provider order identity does not match the request" });
    const attached = await reservationService.attach(invoice._id, invoice.paymentReservation.attemptId, order, req.user._id);
    return res.json({ success: true, data: orderResponse(attached), idempotent: !!attached.existing });
  } catch (error) {
    const status = error.statusCode || 503;
    return res.status(status).json({ success: false, message: status < 500 ? error.message : "Unable to reconcile provider order" });
  }
};

const reconcilePayment = async (req, res) => {
  try {
    const result = await reconcilePaymentAttempt(req.params.id);
    return res.json({ success: true, data: { outcome: result.outcome, retryAllowed: result.retryAllowed, idempotent: !!result.idempotent, payment: publicPayment(result.payment) } });
  } catch (error) {
    const status = error.statusCode || 500;
    if (status >= 500) console.error("Manual payment reconciliation failed", { paymentId: req.params.id, message: error.message });
    return res.status(status).json({ success: false, message: status >= 500 ? "Payment reconciliation is temporarily unavailable" : error.message });
  }
};

const verifyRazorpayPayment = async (req, res) => {
  const orderId = cleanText(req.body.razorpay_order_id, 120);
  const paymentId = cleanText(req.body.razorpay_payment_id, 120);
  const signature = cleanText(req.body.razorpay_signature, 256);
  if (!orderId || !paymentId || !signature) {
    return res.status(400).json({ success: false, message: "Complete Razorpay verification data is required" });
  }
  if (!process.env.RAZORPAY_KEY_SECRET) {
    return res.status(503).json({ success: false, message: "Payment gateway is not configured" });
  }

  try {
    const payment = await Payment.findOne({ razorpayOrderId: orderId });
    if (!payment) return res.status(404).json({ success: false, message: "Unknown payment order" });
    if (!checkoutSignatureMatches(orderId, paymentId, signature, process.env.RAZORPAY_KEY_SECRET)) {
      await Payment.updateOne(
        { _id: payment._id, status: "Created" },
        { $inc: { verificationAttempts: 1 }, $set: { lastVerificationError: "Invalid signature" } }
      );
      return res.status(401).json({ success: false, message: "Payment signature verification failed" });
    }
    if (payment.status === "Paid" && payment.razorpayPaymentId !== paymentId) {
      return res.status(409).json({ success: false, message: "Payment order is already linked to another payment" });
    }

    const result = await finalizeSuccessfulPayment({ orderId, paymentId, paidAt: new Date() });
    const updated = result.payment;
    return res.json({
      success: true,
      data: publicPayment(updated),
      idempotent: result.idempotent,
      invoiceId: updated.invoice ? String(updated.invoice) : null,
    });
  } catch (error) {
    if (error.code === 11000) {
      const current = await Payment.findOne({ razorpayOrderId: orderId });
      if (current?.status === "Paid" && current.razorpayPaymentId === paymentId) {
        return res.json({ success: true, data: publicPayment(current), idempotent: true, invoiceId: current.invoice ? String(current.invoice) : null });
      }
    }
    const status = error.statusCode || 500;
    console.error("Payment verification failed", { orderId, message: error.message });
    return res.status(status).json({ success: false, message: status === 500 ? "Unable to verify payment" : error.message });
  }
};

const getPayments = async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const filter = {};
    if (["Created", "Retryable", "Paid"].includes(req.query.status)) filter.status = req.query.status;
    if (req.query.invoiceNumber) filter.invoiceNumber = cleanText(req.query.invoiceNumber, 80);
    const [payments, total] = await Promise.all([
      Payment.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Payment.countDocuments(filter),
    ]);
    return res.json({ success: true, data: payments.map(publicPayment), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) {
    console.error("Payment history retrieval failed", { message: error.message });
    return res.status(500).json({ success: false, message: "Unable to load payments" });
  }
};

module.exports = { createRazorpayOrder, verifyRazorpayPayment, reconcilePayment, recoverReservation, getPayments };
