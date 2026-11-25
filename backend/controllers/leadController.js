const mongoose = require('mongoose');
const XLSX = require('xlsx');
const Lead = require('../models/Lead');
const User = require('../models/User');
const ActivityLog = require('../models/ActivityLog');
const sendEmail = require('../utils/sendEmail');

const activeStatuses = ['Yet to Start', 'Work In Progress', 'Opportunity', 'Enquiry', 'Quotation', 'Quotation Sent', 'Follow-up'];
const escapeRegex = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const canAccess = (lead, user) => {
  if (['Super Admin', 'Admin'].includes(user.role)) return true;
  const id = String(user._id);
  return String(lead.coordinator_id || '') === id || String(lead.engineer_id || '') === id || lead.createdBy === user.name || lead.assignedTo === user.name;
};

const scopeFor = (user, includeDeleted = false) => {
  const active = includeDeleted ? {} : { status: { $ne: 'deleted' } };
  if (['Super Admin', 'Admin'].includes(user.role)) return active;
  if (user.role === 'Coordinator') return { ...active, $or: [{ coordinator_id: user._id }, { createdBy: user.name }] };
  return { ...active, $or: [{ engineer_id: user._id }, { assignedTo: user.name }] };
};

const createLog = (req, type, description, lead, details = {}) => ActivityLog.create({
  type, description, user: req.user.name, userId: req.user._id, leadId: lead?._id, details,
});

const normalizeProducts = (items) => (Array.isArray(items) ? items : []).map((item) => ({
  productName: String(item.productName || item.name || '').trim(),
  serialNumbers: String(item.serialNumber || item.serialNumbers || '').trim(),
  quantity: Math.max(1, Number(item.quantity) || 1),
  invoiceNo: String(item.invoiceNo || '').trim(),
})).filter((item) => item.productName);

const leadPayload = (body, current = {}) => {
  const fields = ['firstName', 'lastName', 'name', 'company', 'email', 'phone', 'country', 'state', 'city', 'address', 'source', 'status', 'priority', 'assignedTo', 'description', 'failedReason', 'failedMessage', 'failedDate', 'selectedCompany', 'quoteMessage', 'quotationId', 'quoteDate', 'quoteSenderName', 'quoteSenderNumber', 'quoteSenderEmail', 'quotePumpName', 'quoteAddress', 'quoteBranchName', 'partnerLogo', 'partnerName', 'tag', 'qty', 'application', 'liquid', 'flowm', 'headm', 'density', 'suctionPR', 'duty', 'make', 'pumpModel', 'pumpSize', 'capacity', 'dischargePressure', 'reliefValue', 'reliefValueSetPressure', 'shaftSeal', 'Bearing', 'operatingTem', 'designTem', 'hydrotestTem', 'mounting', 'drive', 'BKWDutyPoint', 'BKWRVSetPressure', 'motor', 'pumpBody', 'rotor', 'shaft', 'price', 'incoterms', 'pakFor', 'IECCode', 'deliveryTime'];
  const data = {};
  fields.forEach((key) => { if (body[key] !== undefined) data[key] = body[key]; });
  if (body.leadSource !== undefined) data.source = body.leadSource;
  if (body.products !== undefined) data.products = normalizeProducts(body.products);
  if (data.status === 'Delivered' || data.status === 'Out For Delivery') delete data.status;
  if (!data.name && (data.firstName !== undefined || data.lastName !== undefined)) data.name = `${data.firstName ?? current.firstName ?? ''} ${data.lastName ?? current.lastName ?? ''}`.trim();
  return data;
};

exports.getLeads = async (req, res) => {
  try { res.json({ success: true, data: await Lead.find(scopeFor(req.user)).sort('-createdAt') }); }
  catch (_) { res.status(500).json({ success: false, message: 'Unable to load leads' }); }
};

exports.getdeletedLeads = async (_req, res) => {
  try {
    const since = new Date(); since.setMonth(since.getMonth() - 3);
    res.json({ success: true, data: await Lead.find({ status: 'deleted', updatedAt: { $gte: since } }).sort('-updatedAt') });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to load deleted leads' }); }
};

exports.createLead = async (req, res) => {
  try {
    const data = leadPayload(req.body);
    const required = ['firstName', 'lastName', 'company', 'email', 'phone', 'country', 'state', 'city', 'address'];
    if (required.some((key) => !String(data[key] || '').trim())) return res.status(400).json({ success: false, message: 'Please complete all required lead fields' });
    data.name = data.name || `${data.firstName} ${data.lastName}`.trim();
    const start = new Date(); start.setHours(0, 0, 0, 0); const end = new Date(); end.setHours(23, 59, 59, 999);
    if (await Lead.exists({ email: data.email.toLowerCase(), status: { $ne: 'deleted' }, createdAt: { $gte: start, $lte: end } })) return res.status(409).json({ success: false, message: 'A lead with this email already exists today' });
    Object.assign(data, { createdBy: req.user.name, coordinator_id: req.user._id, coordinator: req.user.name });
    const lead = await Lead.create(data);
    await createLog(req, 'lead_created', `Lead '${lead.name}' was created`, lead, { leadName: lead.name });
    res.status(201).json({ success: true, data: lead });
  } catch (error) { res.status(400).json({ success: false, message: error.message || 'Unable to create lead' }); }
};

exports.updateLead = async (req, res) => {
  try {
    const lead = await Lead.findById(req.params.id);
    if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });
    if (!canAccess(lead, req.user)) return res.status(403).json({ success: false, message: 'Not allowed to update this lead' });
    const changes = leadPayload(req.body, lead); Object.assign(lead, changes); await lead.save();
    await createLog(req, 'lead_updated', `Lead '${lead.name}' was updated`, lead, { fields: Object.keys(changes) });
    res.json({ success: true, data: lead });
  } catch (error) { res.status(400).json({ success: false, message: error.message || 'Unable to update lead' }); }
};

exports.deleteLead = async (req, res) => {
  try {
    const lead = await Lead.findById(req.params.id);
    if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });
    lead.status = 'deleted'; await lead.save(); await createLog(req, 'lead_deleted', `Lead '${lead.name}' was deleted`, lead);
    res.json({ success: true, message: 'Lead deleted' });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to delete lead' }); }
};

exports.addNote = async (req, res) => {
  try {
    const lead = await Lead.findById(req.params.id);
    const note = String(req.body.text || req.body.note || '').trim();
    if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });
    if (!canAccess(lead, req.user)) return res.status(403).json({ success: false, message: 'Not allowed' });
    if (!note) return res.status(400).json({ success: false, message: 'Note is required' });
    lead.notes.push({ text: note, author: req.user.name }); await lead.save();
    await createLog(req, 'lead_note_added', `A note was added to '${lead.name}'`, lead); res.json({ success: true, data: lead });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to add note' }); }
};

exports.updateAssignedTo = async (req, res) => {
  try {
    const lead = await Lead.findById(req.params.id); const engineerId = req.body.engineer_id || req.body.assignedToId || req.body.userId;
    if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });
    if (!mongoose.isValidObjectId(engineerId)) return res.status(400).json({ success: false, message: 'A valid engineer is required' });
    const engineer = await User.findOne({ _id: engineerId, role: 'Engineer', userDeleted: { $ne: true } });
    if (!engineer) return res.status(404).json({ success: false, message: 'Engineer not found' });
    Object.assign(lead, { engineer_id: engineer._id, engineer: engineer.name, assignedTo: engineer.name }); if (lead.status === 'Yet to Start') lead.status = 'Work In Progress';
    await lead.save(); await createLog(req, 'lead_assigned', `Lead '${lead.name}' was assigned to ${engineer.name}`, lead, { assignedTo: engineer.name });
    res.json({ success: true, data: lead });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to assign lead' }); }
};

exports.getEngineersWithTaskCount = async (_req, res) => {
  try {
    const engineers = await User.find({ role: 'Engineer', userDeleted: { $ne: true } }).select('name email phoneNum active'); const ids = engineers.map((user) => user._id);
    const counts = await Lead.aggregate([{ $match: { engineer_id: { $in: ids }, status: { $in: activeStatuses } } }, { $group: { _id: '$engineer_id', count: { $sum: 1 } } }]);
    const countById = new Map(counts.map((item) => [String(item._id), item.count]));
    res.json({ success: true, data: engineers.map((engineer) => ({ ...engineer.toObject(), taskCount: countById.get(String(engineer._id)) || 0 })) });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to load engineers' }); }
};

exports.getCompanyDetail = async (req, res) => {
  try {
    const company = decodeURIComponent(req.params.company || '').trim();
    res.json({ success: true, data: await Lead.find({ ...scopeFor(req.user), company: new RegExp(`^${escapeRegex(company)}$`, 'i') }).sort('-createdAt') });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to load company leads' }); }
};

exports.uploadLeads = async (req, res) => {
  try {
    const file = req.files?.excel;
    if (!file || !/\.xlsx$/i.test(file.name || '')) return res.status(400).json({ success: false, message: 'Only .xlsx files are allowed' });
    const workbook = XLSX.read(file.data || require('fs').readFileSync(file.tempFilePath));
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { defval: '' }); const added = [];
    const start = new Date(); start.setHours(0, 0, 0, 0); const end = new Date(); end.setHours(23, 59, 59, 999);
    for (const row of rows) {
      const data = leadPayload(row); data.name = data.name || `${data.firstName || ''} ${data.lastName || ''}`.trim();
      if (!data.name || !data.email || await Lead.exists({ email: String(data.email).toLowerCase(), status: { $ne: 'deleted' }, createdAt: { $gte: start, $lte: end } })) continue;
      added.push(await Lead.create({ ...data, createdBy: req.user.name, coordinator_id: req.user._id, coordinator: req.user.name }));
    }
    if (!added.length) return res.status(400).json({ success: false, message: 'No new valid leads to upload' });
    await ActivityLog.create({ type: 'leads_uploaded', description: `${added.length} leads uploaded by ${req.user.name}`, user: req.user.name, userId: req.user._id, leadIds: added.map((lead) => lead._id), details: { leadcount: added.length } });
    res.status(201).json({ success: true, message: `${added.length} leads added successfully`, data: added });
  } catch (error) { res.status(400).json({ success: false, message: error.message || 'Unable to upload leads' }); }
};

exports.sendQuotation = async (req, res) => {
  try {
    const lead = await Lead.findById(req.params.id); if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' }); if (!lead.email) return res.status(400).json({ success: false, message: 'Lead email is required' });
    await sendEmail({ to: lead.email, subject: `Quotation${lead.quotationNo ? ` ${lead.quotationNo}` : ''}`, text: `Hello ${lead.name},\n\nYour quotation is ready.\n\nRegards,\nCRM Team` });
    lead.status = 'Quotation Sent'; lead.quotationStatus = 'Sent'; await lead.save(); await createLog(req, 'quotation_sent', `Quotation was sent to '${lead.name}'`, lead);
    res.json({ success: true, data: lead, message: 'Quotation sent successfully' });
  } catch (error) { res.status(503).json({ success: false, message: error.message || 'Unable to send quotation email' }); }
};

// Delivery is owned by the current Delivery & Dispatch module.
exports.updateDelivery = async (_req, res) => res.status(410).json({ success: false, message: 'Lead delivery updates are deprecated; use Delivery & Dispatch.' });
