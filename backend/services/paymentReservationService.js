const mongoose = require('mongoose');
const crypto = require('crypto');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');

const conflict = (message, statusCode = 409) => Object.assign(new Error(message), { statusCode });

// The invoice itself is the serialization point. The reservation is committed
// before any provider request; no time-based cleanup is safe for unknown orders.
async function reserve(invoiceId, createdBy) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const invoice = await Invoice.findById(invoiceId).session(session);
      if (!invoice) throw conflict('Invoice not found', 404);
      if (invoice.paymentReservation) {
        if (invoice.paymentReservation.state === 'Ready') {
          const payment = await Payment.findOne({ invoice: invoice._id, reservationId: invoice.paymentReservation.attemptId, razorpayOrderId: invoice.paymentReservation.orderId, status: 'Created' }).session(session);
          if (payment && invoice.paymentStatus !== 'Paid' && invoice.amountPaid === 0 && invoice.grandTotal === invoice.balanceDue && payment.amount === invoice.balanceDue && payment.receipt === invoice.paymentReservation.receipt && payment.amountPaise === invoice.paymentReservation.amountPaise && payment.currency === invoice.currency && invoice.paymentReservation.currency === invoice.currency && Math.round(invoice.balanceDue * 100) === payment.amountPaise) {
            result = { invoice, payment, existing: true }; return;
          }
        }
        throw conflict('Payment reservation requires reconciliation');
      }
      if (invoice.currency !== 'INR' || invoice.paymentStatus === 'Paid' || invoice.amountPaid !== 0 || invoice.balanceDue !== invoice.grandTotal) throw conflict('Invoice financial state requires reconciliation');
      const amountPaise = Math.round(invoice.balanceDue * 100);
      if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || invoice.balanceDue > 10000000 || Math.abs(amountPaise / 100 - invoice.balanceDue) > 1e-9) throw conflict('Invoice balance is invalid', 422);
      if (await Payment.exists({ $or: [{ invoice: invoice._id }, { invoiceNumber: invoice.invoiceNumber }] }).session(session)) throw conflict('An existing payment attempt requires reconciliation');
      if (!Number.isInteger(invoice.__v)) throw conflict('Invoice version requires reconciliation');
      const reservation = { attemptId: new mongoose.Types.ObjectId(), receipt: `rcpt_${crypto.randomBytes(12).toString('hex')}`, amountPaise, currency: invoice.currency, invoiceVersion: invoice.__v, state: 'Creating' };
      const claimed = await Invoice.findOneAndUpdate({ _id: invoice._id, __v: invoice.__v, paymentReservation: null, amountPaid: 0, balanceDue: invoice.balanceDue, paymentStatus: { $in: ['Unpaid', 'Overdue'] } }, { $set: { paymentReservation: reservation }, $inc: { __v: 1 } }, { new: true, session });
      if (!claimed) throw conflict('Invoice changed during reservation');
      result = { invoice: claimed, reservation, createdBy };
    });
    return result;
  } finally { await session.endSession(); }
}

function validateProviderOrder(invoice, order) {
  const r = invoice.paymentReservation;
  if (!r || !order || typeof order.id !== 'string' || !order.id || order.receipt !== r.receipt || order.amount !== r.amountPaise || order.currency !== r.currency || String(order.notes?.invoiceId || '') !== String(invoice._id)) throw conflict('Provider order does not match the reservation');
}

async function attach(invoiceId, attemptId, order, createdBy) {
  const session = await mongoose.startSession(); let result;
  try {
    await session.withTransaction(async () => {
      const invoice = await Invoice.findById(invoiceId).session(session);
      if (!invoice || !invoice.paymentReservation || String(invoice.paymentReservation.attemptId) !== String(attemptId)) throw conflict('Payment reservation not found');
      validateProviderOrder(invoice, order);
      const r = invoice.paymentReservation;
      if (r.state === 'Ready') {
        const existing = await Payment.findOne({ invoice: invoice._id, reservationId: r.attemptId, razorpayOrderId: order.id, status: 'Created' }).session(session);
        if (!existing) throw conflict('Payment reservation requires reconciliation');
        result = { invoice, payment: existing, existing: true }; return;
      }
      if (!['Creating', 'Uncertain'].includes(r.state) || invoice.paymentStatus === 'Paid' || invoice.amountPaid !== 0 || invoice.balanceDue !== r.amountPaise / 100 || invoice.grandTotal !== invoice.balanceDue || invoice.currency !== r.currency) throw conflict('Invoice or reservation requires reconciliation');
      if (await Payment.exists({ $or: [{ invoice: invoice._id }, { invoiceNumber: invoice.invoiceNumber }, { razorpayOrderId: order.id }] }).session(session)) throw conflict('Existing payment requires reconciliation');
      const [payment] = await Payment.create([{ invoice: invoice._id, reservationId: r.attemptId, invoiceNumber: invoice.invoiceNumber, customerName: invoice.customerName, customerEmail: invoice.customerEmail, customerContact: invoice.customerContact, amount: r.amountPaise / 100, amountPaise: r.amountPaise, currency: r.currency, receipt: r.receipt, razorpayOrderId: order.id, status: 'Created', reconciliationStatus: 'Never', retryAllowed: false, createdBy }], { session });
      const updated = await Invoice.findOneAndUpdate({ _id: invoice._id, __v: invoice.__v, 'paymentReservation.attemptId': r.attemptId, 'paymentReservation.state': { $in: ['Creating', 'Uncertain'] } }, { $set: { 'paymentReservation.state': 'Ready', 'paymentReservation.orderId': order.id }, $inc: { __v: 1 } }, { new: true, session });
      if (!updated) throw conflict('Payment reservation changed concurrently');
      result = { invoice: updated, payment };
    });
    return result;
  } finally { await session.endSession(); }
}

async function markUncertain(invoiceId, attemptId) {
  await Invoice.updateOne({ _id: invoiceId, 'paymentReservation.attemptId': attemptId, 'paymentReservation.state': 'Creating' }, { $set: { 'paymentReservation.state': 'Uncertain' }, $inc: { __v: 1 } });
}

module.exports = { reserve, attach, markUncertain };
