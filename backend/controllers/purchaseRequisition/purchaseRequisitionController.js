const mongoose = require("mongoose");
const PurchaseRequisition = require("../../models/PurchaseRequisition");
const { createRequisition, createRFQFromPR } = require("../../services/procurementIdentityService");
const populated = (query) => query.populate("items.item").populate("requestedBy approvedBy", "name email");
const sendError = (res, error) => { if (error?.code === 11000) return res.status(409).json({ success: false, message: "Duplicate procurement conversion or document number" }); if (error?.name === "VersionError") return res.status(409).json({ success: false, message: "Purchase Requisition changed concurrently" }); if ([20, 251].includes(error?.code) || ['MongooseServerSelectionError', 'MongoServerSelectionError', 'MongoNetworkError', 'MongoNotConnectedError'].includes(error?.name)) return res.status(503).json({ success: false, code: 'REFERENCE_INTEGRITY_UNAVAILABLE', message: 'Procurement reference integrity requires transaction support' }); console.error("Purchase Requisition error:", error); return res.status(error.statusCode || (error.name === "ValidationError" ? 400 : 500)).json({ success: false, message: error.statusCode || error.name === "ValidationError" ? error.message : "Purchase Requisition operation failed" }); };
const createPurchaseRequisition = async (req, res) => { try { return res.status(201).json({ success: true, data: await createRequisition(req.body, req.user._id) }); } catch (error) { return sendError(res, error); } };
const getAllPurchaseRequisitions = async (req, res) => { try { const data = await populated(PurchaseRequisition.find()).sort({ createdAt: -1 }); return res.json({ success: true, data, count: data.length }); } catch (error) { return sendError(res, error); } };
const getSinglePurchaseRequisition = async (req, res) => { try { if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid Purchase Requisition ID" }); const data = await populated(PurchaseRequisition.findById(req.params.id)); if (!data) return res.status(404).json({ success: false, message: "Purchase Requisition not found" }); return res.json({ success: true, data }); } catch (error) { return sendError(res, error); } };
// Bounded actors receive only records whose scalar requester is the current
// user. Legacy/unresolved identities remain unavailable; no populated product
// or unrelated employee fields are disclosed through this read-only view.
const ownFilter = (user) => ({ requestedBy: user._id, legacyIdentity: false, $expr: { $and: [{ $eq: [{ $type: '$requestedBy' }, 'objectId'] }, { $eq: [{ $type: '$legacyIdentity' }, 'bool'] }] } });
const ownFields = 'requisitionNo department requestedBy priority requiredDate status items.itemNameSnapshot items.itemCodeSnapshot items.requestedQuantity createdAt updatedAt';
const getOwnPurchaseRequisitions = async (req, res) => {
  if (Object.keys(req.query).length) return res.status(400).json({ success: false, message: 'Purchase Requisition filters are not supported' });
  try { const data = await PurchaseRequisition.find(ownFilter(req.user)).select(ownFields).sort({ createdAt: -1 }).lean(); return res.json({ success: true, data, count: data.length }); }
  catch (error) { return sendError(res, error); }
};
const getOwnPurchaseRequisition = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id) || Object.keys(req.query).length) return res.status(400).json({ success: false, message: 'Invalid Purchase Requisition request' });
  try { const data = await PurchaseRequisition.findOne({ $and: [{ _id: req.params.id }, ownFilter(req.user)] }).select(ownFields).lean(); return data ? res.json({ success: true, data }) : res.status(404).json({ success: false, message: 'Purchase Requisition not found' }); }
  catch (error) { return sendError(res, error); }
};
const updatePurchaseRequisitionStatus = async (req, res) => {
  try {
    const pr = await PurchaseRequisition.findById(req.params.id);
    if (!pr) return res.status(404).json({ success: false, message: "Purchase Requisition not found" });
    const allowed = { DRAFT: ["PENDING", "CANCELLED"], PENDING: ["APPROVED", "REJECTED", "CANCELLED"], APPROVED: ["CANCELLED"] };
    const status = String(req.body.status || "").toUpperCase();
    if (!(allowed[pr.status] || []).includes(status)) return res.status(409).json({ success: false, message: `Cannot change Purchase Requisition from ${pr.status} to ${status}` });
    if (["APPROVED", "REJECTED"].includes(status)) {
      if (![pr.requestedBy, pr.submittedBy, req.user._id].every((id) => mongoose.isValidObjectId(id))) return res.status(409).json({ success: false, message: "Transaction ownership cannot be established" });
      if ([pr.requestedBy, pr.submittedBy].some((id) => String(id) === String(req.user._id))) return res.status(403).json({ success: false, message: "A user cannot approve their own transaction" });
    }
    pr.status = status;
    if (status === "PENDING") { pr.submittedBy = req.user._id; pr.submittedAt = new Date(); }
    if (status === "APPROVED") { pr.approvedBy = req.user._id; pr.approvedAt = new Date(); }
    if (status === "REJECTED") { pr.rejectedBy = req.user._id; pr.rejectedAt = new Date(); }
    await pr.save();
    return res.json({ success: true, data: pr });
  } catch (error) { return sendError(res, error); }
};
const convertToRFQ = async (req, res) => { try { const data = await createRFQFromPR(req.params.id, req.body, req.user._id); return res.status(data.alreadyCreated ? 200 : 201).json({ success: true, message: data.alreadyCreated ? "RFQ already exists for this sourcing round" : "RFQ created from approved requisition", data: data.rfq }); } catch (error) { return sendError(res, error); } };
module.exports = { createPurchaseRequisition, getAllPurchaseRequisitions, getSinglePurchaseRequisition, getOwnPurchaseRequisitions, getOwnPurchaseRequisition, updatePurchaseRequisitionStatus, convertToRFQ };
