const mongoose = require('mongoose');
const XLSX = require('xlsx');
const Lead = require('../models/Lead');
const User = require('../models/User');
const ActivityLog = require('../models/ActivityLog');
const sendEmail = require('../utils/sendEmail');
const { hasQuotationContent, quotationReadProjection, visibleLead } = require('../utils/leadQuotationFields');
const { resolvePermission } = require('../services/authorizationService');
const { scopeFor, byIdWithinScope } = require('../services/leadAccessService');
const { intersect, scopeAggregation, resolveScopePolicy } = require('../services/resourceScopeService');
const { resolveRoleKey } = require('../services/rbacRegistryService');

const activeStatuses = ['Yet to Start', 'Work In Progress', 'Opportunity', 'Enquiry', 'Quotation', 'Quotation Sent', 'Follow-up'];
const escapeRegex = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Shared with lead-based reports so a report grant does not bypass the same
// record visibility applied to the Leads API.
exports.scopeFor = scopeFor;

const createLog = (req, type, description, lead, details = {}, session) => {
  const log = { type, description, user: req.user.name, userId: req.user._id, leadId: lead?._id, details };
  return session ? ActivityLog.create([log], { session }) : ActivityLog.create(log);
};

// A write to the same User document that administration updates is essential:
// a transaction containing only a read would permit snapshot write skew.
const lockEligibleEngineer = (id, session) => User.findOneAndUpdate(
  { _id: id, role: { $in: ['Engineer', 'engineer'] }, userDeleted: false, isWork: true, $expr: { $eq: [{ $type: '$role' }, 'string'] } },
  { $inc: { assignmentGuardVersion: 1 } },
  { session, new: true, timestamps: false },
);

const withAssignmentTransaction = async (work) => {
  const session = await mongoose.startSession();
  try { let result; await session.withTransaction(async () => { result = await work(session); }); return result; }
  finally { await session.endSession(); }
};
const assignmentError = (status, message) => Object.assign(new Error(message), { status });

const normalizeProducts = (items) => (Array.isArray(items) ? items : []).map((item) => ({
  productName: String(item.productName || item.name || '').trim(),
  serialNumbers: String(item.serialNumber || item.serialNumbers || '').trim(),
  quantity: Math.max(1, Number(item.quantity) || 1),
  invoiceNo: String(item.invoiceNo || '').trim(),
})).filter((item) => item.productName);

const leadPayload = (body, current = {}) => {
  const fields = ['firstName', 'lastName', 'name', 'company', 'email', 'phone', 'country', 'state', 'city', 'address', 'source', 'status', 'priority', 'description', 'failedReason', 'failedMessage', 'failedDate', 'selectedCompany', 'quoteMessage', 'quotationId', 'quoteDate', 'quoteSenderName', 'quoteSenderNumber', 'quoteSenderEmail', 'quotePumpName', 'quoteAddress', 'quoteBranchName', 'partnerLogo', 'partnerName', 'tag', 'qty', 'application', 'liquid', 'flowm', 'headm', 'density', 'suctionPR', 'duty', 'make', 'pumpModel', 'pumpSize', 'capacity', 'dischargePressure', 'reliefValue', 'reliefValueSetPressure', 'shaftSeal', 'Bearing', 'operatingTem', 'designTem', 'hydrotestTem', 'mounting', 'drive', 'BKWDutyPoint', 'BKWRVSetPressure', 'motor', 'pumpBody', 'rotor', 'shaft', 'price', 'incoterms', 'pakFor', 'IECCode', 'deliveryTime'];
  const data = {};
  fields.forEach((key) => { if (body[key] !== undefined) data[key] = body[key]; });
  if (body.leadSource !== undefined) data.source = body.leadSource;
  if (body.products !== undefined) data.products = normalizeProducts(body.products);
  if (data.status === 'Delivered' || data.status === 'Out For Delivery') delete data.status;
  if (!data.name && (data.firstName !== undefined || data.lastName !== undefined)) data.name = `${data.firstName ?? current.firstName ?? ''} ${data.lastName ?? current.lastName ?? ''}`.trim();
  return data;
};

exports.getLeads = async (req, res) => {
  try { res.json({ success: true, data: await Lead.find(scopeFor(req.user), req.canViewQuotation ? null : quotationReadProjection).sort('-createdAt') }); }
  catch (_) { res.status(500).json({ success: false, message: 'Unable to load leads' }); }
};

exports.getdeletedLeads = async (req, res) => {
  try {
    const since = new Date(); since.setMonth(since.getMonth() - 3);
    res.json({ success: true, data: await Lead.find(intersect(scopeFor(req.user, true), { status: 'deleted', updatedAt: { $gte: since } }), req.canViewQuotation ? null : quotationReadProjection).sort('-updatedAt') });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to load deleted leads' }); }
};

exports.createLead = async (req, res) => {
  try {
    const data = leadPayload(req.body);
    const required = ['firstName', 'lastName', 'company', 'email', 'phone', 'country', 'state', 'city', 'address'];
    if (required.some((key) => !String(data[key] || '').trim())) return res.status(400).json({ success: false, message: 'Please complete all required lead fields' });
    data.name = data.name || `${data.firstName} ${data.lastName}`.trim();
    if (req.body.assignedTo && !req.body.engineer_id) return res.status(400).json({ success: false, message: 'A valid engineer ID is required for assignment' });
    if (req.body.engineer_id && !mongoose.isObjectIdOrHexString(req.body.engineer_id)) return res.status(400).json({ success: false, message: 'A valid engineer is required' });
    const start = new Date(); start.setHours(0, 0, 0, 0); const end = new Date(); end.setHours(23, 59, 59, 999);
    const duplicateQuery = { email: data.email.toLowerCase(), status: { $ne: 'deleted' }, createdAt: { $gte: start, $lte: end } };
    if (!req.body.engineer_id && await Lead.exists(duplicateQuery)) return res.status(409).json({ success: false, message: 'A lead with this email already exists today' });
    Object.assign(data, { createdBy: req.user.name, coordinator_id: req.user._id, coordinator: req.user.name });
    let lead;
    if (req.body.engineer_id) {
      lead = await withAssignmentTransaction(async (session) => {
        const engineer = await lockEligibleEngineer(req.body.engineer_id, session);
        if (!engineer) throw assignmentError(404, 'Engineer not found');
        if (await Lead.exists(duplicateQuery).session(session)) throw assignmentError(409, 'A lead with this email already exists today');
        const [created] = await Lead.create([{ ...data, engineer_id: engineer._id, assignedTo: engineer.name }], { session });
        await createLog(req, 'lead_created', `Lead '${created.name}' was created`, created, { leadName: created.name }, session);
        return created;
      });
    } else {
      lead = await Lead.create(data);
      await createLog(req, 'lead_created', `Lead '${lead.name}' was created`, lead, { leadName: lead.name });
    }
    res.status(201).json({ success: true, data: visibleLead(lead, req.canViewQuotation) });
  } catch (error) { res.status(error.status || 400).json({ success: false, message: error.status ? error.message : 'Unable to create lead' }); }
};

exports.updateLead = async (req, res) => {
  try {
    const lead = await Lead.findOne(byIdWithinScope(req.params.id, req.user, true), req.canViewQuotation ? null : quotationReadProjection);
    if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });
    const changes = leadPayload(req.body, lead); Object.assign(lead, changes); await lead.save();
    await createLog(req, 'lead_updated', `Lead '${lead.name}' was updated`, lead, { fields: Object.keys(changes) });
    res.json({ success: true, data: visibleLead(lead, req.canViewQuotation) });
  } catch (_) { res.status(400).json({ success: false, message: 'Unable to update lead' }); }
};

exports.deleteLead = async (req, res) => {
  try {
    const lead = await Lead.findOne(byIdWithinScope(req.params.id, req.user, true), quotationReadProjection);
    if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });
    lead.status = 'deleted'; await lead.save(); await createLog(req, 'lead_deleted', `Lead '${lead.name}' was deleted`, lead);
    res.json({ success: true, message: 'Lead deleted' });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to delete lead' }); }
};

exports.addNote = async (req, res) => {
  try {
    const lead = await Lead.findOne(byIdWithinScope(req.params.id, req.user, true), req.canViewQuotation ? null : quotationReadProjection);
    const note = String(req.body.text || req.body.note || '').trim();
    if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });
    if (!note) return res.status(400).json({ success: false, message: 'Note is required' });
    lead.notes.push({ text: note, author: req.user.name }); await lead.save();
    await createLog(req, 'lead_note_added', `A note was added to '${lead.name}'`, lead); res.json({ success: true, data: visibleLead(lead, req.canViewQuotation) });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to add note' }); }
};

exports.updateAssignedTo = async (req, res) => {
  try {
    const engineerId = req.body.engineer_id || req.body.assignedToId || req.body.userId;
    const lead = await withAssignmentTransaction(async (session) => {
      const found = await Lead.findOne(byIdWithinScope(req.params.id, req.user, true), req.canViewQuotation ? null : quotationReadProjection).session(session);
      if (!found) throw assignmentError(404, 'Lead not found');
      if (!mongoose.isObjectIdOrHexString(engineerId)) throw assignmentError(400, 'A valid engineer is required');
      const engineer = await lockEligibleEngineer(engineerId, session);
      if (!engineer) throw assignmentError(404, 'Engineer not found');
      Object.assign(found, { engineer_id: engineer._id, engineer: engineer.name, assignedTo: engineer.name });
      if (found.status === 'Yet to Start') found.status = 'Work In Progress';
      await found.save({ session });
      await createLog(req, 'lead_assigned', `Lead '${found.name}' was assigned to ${engineer.name}`, found, { assignedTo: engineer.name }, session);
      return found;
    });
    res.json({ success: true, data: visibleLead(lead, req.canViewQuotation) });
  } catch (error) { res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Unable to assign lead' }); }
};

exports.getEngineersWithTaskCount = async (req, res) => {
  try {
    const role = resolveRoleKey(req.user?.role);
    const privileged = ['admin', 'super_admin'].includes(role);
    if ((!privileged && !['coordinator', 'engineer'].includes(role)) || !resolveScopePolicy(req.user, 'lead').allowed) {
      return res.status(403).json({ success: false, message: 'Unsupported resource scope' });
    }
    const engineers = await User.find({
      role: { $in: ['Engineer', 'engineer'] }, userDeleted: false, isWork: true,
      $expr: { $and: [{ $eq: [{ $type: '$userDeleted' }, 'bool'] }, { $eq: [{ $type: '$isWork' }, 'bool'] }, { $eq: [{ $type: '$role' }, 'string'] }] },
    }).select(privileged ? 'name email phoneNum active' : 'name'); const ids = engineers.map((user) => user._id);
    const counts = await Lead.aggregate(scopeAggregation(req.user, 'lead', [{ $match: { engineer_id: { $in: ids }, status: { $in: activeStatuses } } }, { $group: { _id: '$engineer_id', count: { $sum: 1 } } }], { includeDeleted: true }));
    const countById = new Map(counts.map((item) => [String(item._id), item.count]));
    res.json({ success: true, data: engineers.map((engineer) => ({ ...(privileged ? engineer.toObject() : { _id: engineer._id, name: engineer.name }), taskCount: countById.get(String(engineer._id)) || 0 })) });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to load engineers' }); }
};

exports.getCompanyDetail = async (req, res) => {
  try {
    const company = decodeURIComponent(req.params.company || '').trim();
    res.json({ success: true, data: await Lead.find(intersect(scopeFor(req.user), { company: new RegExp(`^${escapeRegex(company)}$`, 'i') }), req.canViewQuotation ? null : quotationReadProjection).sort('-createdAt') });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to load company leads' }); }
};

exports.uploadLeads = async (req, res) => {
  try {
    const file = req.files?.excel;
    if (!file || !/\.xlsx$/i.test(file.name || '')) return res.status(400).json({ success: false, message: 'Only .xlsx files are allowed' });
    const contents = file.data?.length ? file.data : require('fs').readFileSync(file.tempFilePath);
    const workbook = XLSX.read(contents);
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { defval: '' }); const added = [];
    if (rows.some((row) => hasQuotationContent(row, { includeEmpty: false }))) {
      let decision;
      try { decision = await resolvePermission({ user: req.user, moduleKey: 'quotations', actionKey: 'create' }); }
      catch (_) { return res.status(503).json({ success: false, message: 'Authorization service unavailable' }); }
      if (!decision.allowed) return res.status(decision.status === 503 ? 503 : 403).json({ success: false, message: decision.status === 503 ? 'Authorization service unavailable' : 'Not authorized' });
    }
    const start = new Date(); start.setHours(0, 0, 0, 0); const end = new Date(); end.setHours(23, 59, 59, 999);
    for (const row of rows) {
      const data = leadPayload(row); data.name = data.name || `${data.firstName || ''} ${data.lastName || ''}`.trim();
      if (!data.name || !data.email || await Lead.exists({ email: String(data.email).toLowerCase(), status: { $ne: 'deleted' }, createdAt: { $gte: start, $lte: end } })) continue;
      added.push(await Lead.create({ ...data, createdBy: req.user.name, coordinator_id: req.user._id, coordinator: req.user.name }));
    }
    if (!added.length) return res.status(400).json({ success: false, message: 'No new valid leads to upload' });
    await ActivityLog.create({ type: 'leads_uploaded', description: `${added.length} leads uploaded by ${req.user.name}`, user: req.user.name, userId: req.user._id, leadIds: added.map((lead) => lead._id), details: { leadcount: added.length } });
    res.status(201).json({ success: true, message: `${added.length} leads added successfully`, data: added.map((lead) => visibleLead(lead, req.canViewQuotation)) });
  } catch (_) { res.status(400).json({ success: false, message: 'Unable to upload leads' }); }
};

exports.sendQuotation = async (req, res) => {
  try {
    const lead = await Lead.findOne(byIdWithinScope(req.params.id, req.user, true), req.canViewQuotation ? null : quotationReadProjection); if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' }); if (!lead.email) return res.status(400).json({ success: false, message: 'Lead email is required' });
    await sendEmail({ to: lead.email, subject: `Quotation${lead.quotationNo ? ` ${lead.quotationNo}` : ''}`, text: `Hello ${lead.name},\n\nYour quotation is ready.\n\nRegards,\nCRM Team` });
    lead.status = 'Quotation Sent'; lead.quotationStatus = 'Sent'; await lead.save(); await createLog(req, 'quotation_sent', `Quotation was sent to '${lead.name}'`, lead);
    res.json({ success: true, data: visibleLead(lead, req.canViewQuotation), message: 'Quotation sent successfully' });
  } catch (_) { res.status(503).json({ success: false, message: 'Unable to send quotation email' }); }
};

// Delivery is owned by the current Delivery & Dispatch module.
exports.updateDelivery = async (_req, res) => res.status(410).json({ success: false, message: 'Lead delivery updates are deprecated; use Delivery & Dispatch.' });
