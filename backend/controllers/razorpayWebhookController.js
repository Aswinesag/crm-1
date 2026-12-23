const crypto = require("crypto");
const RazorpayWebhookEvent = require("../models/RazorpayWebhookEvent");
const { webhookSignatureMatches } = require("../utils/razorpaySignatures");
const { ReconciliationError, finalizeSuccessfulPayment } = require("../services/paymentReconciliationService");

const SUPPORTED_EVENTS = new Set(["payment.captured", "order.paid"]);
const LEASE_MS = 60_000;
const cleanId = (value, max = 160) => typeof value === "string" ? value.trim().slice(0, max) : "";

const extractSuccessfulPayment = (payload) => {
  const payment = payload?.payload?.payment?.entity;
  const order = payload?.payload?.order?.entity;
  const paymentId = cleanId(payment?.id);
  const orderId = cleanId(payment?.order_id || order?.id);
  const amountPaise = payment?.amount;
  const currency = cleanId(payment?.currency, 10).toUpperCase();
  if (!paymentId || !orderId || payment?.status !== "captured" || payment?.captured !== true) {
    throw new ReconciliationError("Webhook does not contain a captured payment", 422);
  }
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || currency !== "INR") {
    throw new ReconciliationError("Webhook contains invalid payment financial data", 422);
  }
  if (order?.id && order.id !== orderId) {
    throw new ReconciliationError("Webhook order and payment associations conflict", 422);
  }
  if (payload.event === "order.paid" && order?.status !== "paid") {
    throw new ReconciliationError("Webhook order is not paid", 422);
  }
  const timestampSeconds = payment.created_at;
  const paidAt = Number.isSafeInteger(timestampSeconds) && timestampSeconds > 0
    ? new Date(timestampSeconds * 1000)
    : new Date();
  return { paymentId, orderId, amountPaise, currency, paidAt };
};

const persistEvent = async ({ eventId, eventType, paymentId, orderId, payloadHash }) => {
  try {
    return await RazorpayWebhookEvent.create({
      eventId, eventType, razorpayPaymentId: paymentId, razorpayOrderId: orderId, payloadHash,
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    return RazorpayWebhookEvent.findOne({ eventId });
  }
};

const claimEvent = (event) => {
  const now = new Date();
  return RazorpayWebhookEvent.findOneAndUpdate(
    {
      _id: event._id,
      $or: [
        { status: "Received" },
        { status: "Processing", leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: { status: "Processing", processingStartedAt: now, leaseUntil: new Date(now.getTime() + LEASE_MS), leaseToken: crypto.randomBytes(24).toString("hex"), processingError: "" },
      $inc: { attempts: 1 },
    },
    { new: true }
  );
};

const updateTerminalStatus = (eventId, leaseToken, status, processingError = "") =>
  RazorpayWebhookEvent.updateOne(
    { _id: eventId, status: "Processing", leaseToken },
    { $set: { status, processedAt: new Date(), processingError, leaseUntil: null, leaseToken: "" } }
  );

const razorpayWebhook = async (req, res) => {
  if (!process.env.RAZORPAY_WEBHOOK_SECRET) {
    return res.status(503).json({ success: false, message: "Webhook is not configured" });
  }
  if (!Buffer.isBuffer(req.body)) {
    return res.status(415).json({ success: false, message: "Webhook body must be application/json" });
  }
  const signature = req.get("x-razorpay-signature");
  if (!signature || !webhookSignatureMatches(req.body, signature, process.env.RAZORPAY_WEBHOOK_SECRET)) {
    return res.status(401).json({ success: false, message: "Invalid webhook signature" });
  }
  const rawEventId = req.get("x-razorpay-event-id");
  if (typeof rawEventId !== "string" || rawEventId.trim().length > 160) return res.status(400).json({ success: false, message: "Invalid webhook event ID" });
  const eventId = cleanId(rawEventId);
  if (!eventId) return res.status(400).json({ success: false, message: "Webhook event ID is required" });

  let payload;
  try {
    payload = JSON.parse(req.body.toString("utf8"));
  } catch {
    return res.status(400).json({ success: false, message: "Webhook payload is invalid JSON" });
  }
  const eventType = cleanId(payload?.event, 80);
  let details = {};
  let extractionError;
  if (SUPPORTED_EVENTS.has(eventType)) {
    try { details = extractSuccessfulPayment(payload); } catch (error) { extractionError = error; }
  }

  try {
    const payloadHash = crypto.createHash("sha256").update(req.body).digest("hex");
    const event = await persistEvent({ eventId, eventType: eventType || "unknown", ...details, payloadHash });
    // Historical events without hashes cannot safely be equated to a replay.
    if (!event || !event.payloadHash || event.payloadHash !== payloadHash) {
      return res.status(409).json({ success: false, message: "Webhook event identity requires reconciliation" });
    }
    if (["Processed", "Ignored", "Failed"].includes(event.status)) {
      return res.status(200).json({ success: true, duplicate: true, status: event.status });
    }
    const claimed = await claimEvent(event);
    // Do not acknowledge an in-flight lease: its owner may have crashed and
    // there is no background worker guaranteed to resume it.
    if (!claimed) return res.status(503).json({ success: false, duplicate: true, status: "Processing" });

    if (!SUPPORTED_EVENTS.has(eventType)) {
      const updated = await updateTerminalStatus(claimed._id, claimed.leaseToken, "Ignored", "Unsupported event type");
      if (updated.modifiedCount !== 1) return res.status(503).json({ success: false, message: "Webhook processing lease was lost" });
      return res.status(200).json({ success: true, status: "Ignored" });
    }
    if (extractionError) {
      const updated = await updateTerminalStatus(claimed._id, claimed.leaseToken, "Failed", extractionError.message);
      if (updated.modifiedCount !== 1) return res.status(503).json({ success: false, message: "Webhook processing lease was lost" });
      return res.status(200).json({ success: true, status: "Failed" });
    }

    try {
      const result = await finalizeSuccessfulPayment({ ...details, webhookEventId: claimed._id, webhookLeaseToken: claimed.leaseToken });
      return res.status(200).json({ success: true, status: "Processed", idempotent: result.idempotent });
    } catch (error) {
      if (error instanceof ReconciliationError && error.permanent) {
        const updated = await updateTerminalStatus(claimed._id, claimed.leaseToken, "Failed", error.message);
        if (updated.modifiedCount !== 1) return res.status(503).json({ success: false, message: "Webhook processing lease was lost" });
        return res.status(200).json({ success: true, status: "Failed" });
      }
      await RazorpayWebhookEvent.updateOne(
        { _id: claimed._id, status: "Processing", leaseToken: claimed.leaseToken },
        { $set: { status: "Received", processingError: "Temporary processing failure", leaseUntil: null, leaseToken: "" } }
      );
      console.error("Razorpay webhook processing failed", { eventId, eventType, message: error.message });
      return res.status(503).json({ success: false, message: "Webhook processing is temporarily unavailable" });
    }
  } catch (error) {
    console.error("Razorpay webhook persistence failed", { eventId, eventType, message: error.message });
    return res.status(503).json({ success: false, message: "Webhook processing is temporarily unavailable" });
  }
};

module.exports = { razorpayWebhook, extractSuccessfulPayment };
