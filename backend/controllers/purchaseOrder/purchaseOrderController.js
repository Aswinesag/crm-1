const mongoose = require("mongoose");
const PurchaseOrder = require("../../models/PurchaseOrder");
const Vendor = require("../../models/Vendor");
const Warehouse = require("../../models/Warehouse");
const { models } = require("../../services/canonicalInventoryService");
const PurchaseBill = require("../../models/PurchaseBill");

const populated = (query) => query.populate("vendorId", "vendorCode vendorName email phone").populate("warehouseId", "warehouseCode warehouseName").populate("sourceRequisition", "requisitionNo status").populate("sourceRFQ", "rfqNumber status").populate("items.item");
const error = (res, cause) => res.status(cause.statusCode || (cause.name === "ValidationError" ? 400 : 500)).json({ success: false, message: cause.statusCode || cause.name === "ValidationError" ? cause.message : "Purchase Order operation failed" });
const validate = async (body) => {
  if (!mongoose.isObjectIdOrHexString(body.vendorId) || !(await Vendor.exists({ _id: body.vendorId }))) throw Object.assign(new Error("Valid vendor is required"), { statusCode: 400 });
  if (body.warehouseId && (!mongoose.isObjectIdOrHexString(body.warehouseId) || !(await Warehouse.exists({ _id: body.warehouseId })))) throw Object.assign(new Error("Warehouse not found"), { statusCode: 400 });
  if (!Array.isArray(body.items) || !body.items.length) throw Object.assign(new Error("At least one PO item is required"), { statusCode: 400 });
  for (const line of body.items) {
    if (!line || typeof line !== 'object' || Array.isArray(line) || typeof line.itemType !== 'string' || !Object.hasOwn(models, line.itemType) || !mongoose.isObjectIdOrHexString(line.item)) throw Object.assign(new Error("Invalid canonical PO item identity"), { statusCode: 400 });
    if (Object.hasOwn(line, '_id') || ['sourcePR', 'sourcePRLine', 'sourceRFQ', 'sourceRFQLine', 'sourceQuotation'].some((field) => line[field] != null) || (line.receivedQuantity != null && line.receivedQuantity !== 0)) throw Object.assign(new Error('Direct Purchase Order lines cannot specify source documents or received quantities'), { statusCode: 400 });
    if (!(await models[line.itemType].exists({ _id: line.item }))) throw Object.assign(new Error("Invalid canonical PO item identity"), { statusCode: 400 });
  }
};
// Directly created Purchase Orders always begin as DRAFT.  Approval is a
// separate, RBAC-protected workflow action and must not be smuggled in through
// a client-supplied create payload.
const createPurchaseOrder = async (req, res) => { try { await validate(req.body); const data = await PurchaseOrder.create({ ...req.body, status: "DRAFT", createdBy: req.user._id, approvedBy: null, approvedAt: null, submittedBy: null, submittedAt: null, sourceRequisition: null, sourceRFQ: null, sourceQuotation: null, conversionKey: undefined, billingVersion: 0, __v: 0 }); return res.status(201).json({ success: true, data }); } catch (cause) { return error(res, cause); } };
const getAllPurchaseOrders = async (req, res) => { try { return res.json({ success: true, data: await populated(PurchaseOrder.find()).sort({ createdAt: -1 }) }); } catch (cause) { return error(res, cause); } };
const getSinglePurchaseOrder = async (req, res) => { try { const data = await populated(PurchaseOrder.findById(req.params.id)); if (!data) return res.status(404).json({ success: false, message: "Purchase Order not found" }); return res.json({ success: true, data }); } catch (cause) { return error(res, cause); } };
const updatePOStatus = async (req, res) => {
  try {
    const status = req.body.status;
    const sources = { APPROVED: ["DRAFT"], SENT: ["APPROVED"], CANCELLED: ["DRAFT", "APPROVED", "SENT"] };
    if (!sources[status]) return res.status(400).json({ success: false, message: "Invalid manual Purchase Order status" });
    const current = await PurchaseOrder.findById(req.params.id).select('+billingVersion');
    if (!current) return res.status(404).json({ success: false, message: "Purchase Order not found" });
    if (status === "CANCELLED" && await PurchaseBill.exists({ purchaseOrder: req.params.id, status: { $in: ["SUBMITTED", "APPROVED"] } })) return res.status(409).json({ success: false, message: "Cannot cancel Purchase Order because supplier billing depends on it" });
    if (!sources[status].includes(current.status)) return res.status(409).json({ success: false, message: "Purchase Order is not eligible for this transition" });
    // RFQ conversion reserves quantities in several documents. Until a
    // transactional release exists, cancellation must not strand allocations.
    if (status === "CANCELLED" && current.sourceRFQ) return res.status(409).json({ success: false, message: "RFQ-generated Purchase Orders require allocation release before cancellation" });
    if (status === "APPROVED") {
      if (!mongoose.isValidObjectId(current.createdBy) || !mongoose.isValidObjectId(req.user?._id)) return res.status(409).json({ success: false, message: "Transaction ownership cannot be established" });
      if (String(current.createdBy) === String(req.user._id)) return res.status(403).json({ success: false, message: "A user cannot approve their own transaction" });
      if (current.submittedBy && !mongoose.isValidObjectId(current.submittedBy)) return res.status(409).json({ success: false, message: "Transaction ownership cannot be established" });
      if (current.submittedBy && String(current.submittedBy) === String(req.user._id)) return res.status(403).json({ success: false, message: "A user cannot approve their own transaction" });
    }
    const update = { status };
    if (status === "APPROVED") Object.assign(update, { approvedBy: req.user._id, approvedAt: new Date() });
    if (status === "SENT") Object.assign(update, { submittedBy: req.user._id, submittedAt: new Date() });
    const filter = { _id: current._id, status: current.status, __v: current.__v };
    if (status === "CANCELLED") filter.billingVersion = current.billingVersion;
    if (status === "APPROVED") { filter.createdBy = current.createdBy; filter.submittedBy = current.submittedBy || null; }
    const data = await PurchaseOrder.findOneAndUpdate(filter, { $set: update, $inc: { __v: 1 } }, { new: true, runValidators: true });
    if (!data) return res.status(409).json({ success: false, message: "Purchase Order changed concurrently" });
    return res.json({ success: true, data });
  } catch (cause) { return error(res, cause); }
};
module.exports = { createPurchaseOrder, getAllPurchaseOrders, getSinglePurchaseOrder, updatePOStatus };
