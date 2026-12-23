const Ticket = require('../models/Ticket');
const User = require('../models/User');
const mongoose = require('mongoose');
const sendEmail = require('../utils/sendEmail');
const { resolvePermission } = require('../services/authorizationService');
const { resolveScopePolicy, scopeForResource, scopedIdQuery } = require('../services/resourceScopeService');

// Existing visibility rules also apply to mutations after RBAC succeeds.
const visibleTicketQuery = (user) => scopeForResource(user, 'ticket');
// Admin's established ticket view includes the creator email. Bounded ticket
// viewers only need the creator's name for the existing ticket screens.
const ticketUserFields = (policy) => policy.policy === 'company_wide' ? 'name email' : 'name';

const createTicket = async (req, res) => {
  try {
    if (!resolveScopePolicy(req.user, 'ticket').allowed) return res.status(403).json({ success: false, message: 'Unsupported resource scope' });
    const { title, description, category, image } = req.body;
    if (![title, description, category].every((value) => String(value || '').trim())) return res.status(400).json({ success: false, message: 'Title, description, and category are required' });
    const ticket = await Ticket.create({ user: req.user._id, title: title.trim(), description: description.trim(), category: category.trim(), image: String(image || '').trim() });
    if (process.env.ADMIN_EMAIL) {
      try { await sendEmail({ to: process.env.ADMIN_EMAIL, subject: `New support ticket: ${ticket.title}`, text: `Raised by: ${req.user.name} (${req.user.email})\nCategory: ${ticket.category}\n\n${ticket.description}` }); }
      catch (error) { console.error('Ticket notification could not be sent:', error.message); }
    }
    res.status(201).json({ success: true, message: 'Ticket created successfully', ticket });
  } catch (_) { res.status(400).json({ success: false, message: 'Unable to create ticket' }); }
};

const getTicketCount = async (req, res) => {
  try {
    if (!resolveScopePolicy(req.user, 'ticket').allowed) return res.status(403).json({ success: false, message: 'Unsupported resource scope' });
    const policy = resolveScopePolicy(req.user, 'ticket');
    // Count remains own-only even for administrators, but malformed arrays
    // must not match a scalar user ID under MongoDB equality semantics.
    const query = policy.policy === 'company_wide'
      ? { user: req.user._id, $expr: { $eq: [{ $type: '$user' }, 'objectId'] } }
      : visibleTicketQuery(req.user);
    res.json({ success: true, count: await Ticket.countDocuments(query) });
  }
  catch (_) { res.status(500).json({ success: false, message: 'Unable to fetch ticket count' }); }
};

const getAllTickets = async (req, res) => {
  try {
    const policy = resolveScopePolicy(req.user, 'ticket');
    if (!policy.allowed) return res.status(403).json({ success: false, message: 'Unsupported resource scope' });
    const query = visibleTicketQuery(req.user);
    const tickets = await Ticket.find(query).populate('user', ticketUserFields(policy)).sort('-createdAt');
    res.json({ success: true, tickets, data: tickets });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to load tickets' }); }
};

const updateTicketStatus = async (req, res) => {
  try {
    const policy = resolveScopePolicy(req.user, 'ticket');
    if (!policy.allowed) return res.status(403).json({ success: false, message: 'Unsupported resource scope' });
    const { status } = req.body;
    if (!['active', 'pending', 'closed'].includes(status)) return res.status(400).json({ success: false, message: 'Invalid ticket status' });
    const ticket = await Ticket.findOneAndUpdate(scopedIdQuery(req.user, 'ticket', req.params.id), { status }, { new: true, runValidators: true }).populate('user', ticketUserFields(policy));
    if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found' });
    res.json({ success: true, ticket, data: ticket });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to update ticket' }); }
};

const getTicket = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid ticket ID' });
  try {
    const policy = resolveScopePolicy(req.user, 'ticket');
    if (!policy.allowed) return res.status(403).json({ success: false, message: 'Unsupported resource scope' });
    const ticket = await Ticket.findOne(scopedIdQuery(req.user, 'ticket', req.params.id)).populate('user', ticketUserFields(policy));
    return ticket ? res.json({ success: true, data: ticket }) : res.status(404).json({ success: false, message: 'Ticket not found' });
  } catch (_) { return res.status(503).json({ success: false, message: 'Unable to load ticket' }); }
};

const addTicketComment = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id) || !req.body || Object.keys(req.body).some((key) => key !== 'text') || typeof req.body.text !== 'string' || !req.body.text.trim() || req.body.text.trim().length > 2000) return res.status(400).json({ success: false, message: 'A valid ticket and comment are required' });
  try {
    const policy = resolveScopePolicy(req.user, 'ticket');
    if (!policy.allowed) return res.status(403).json({ success: false, message: 'Unsupported resource scope' });
    // Scope is part of the atomic update, so reassignment cannot turn a stale
    // prior read into an authorized write. Author is always server-derived.
    const ticket = await Ticket.findOneAndUpdate(scopedIdQuery(req.user, 'ticket', req.params.id), { $push: { comments: { author: req.user._id, text: req.body.text.trim() } } }, { new: true, runValidators: true }).populate('user', ticketUserFields(policy));
    return ticket ? res.status(201).json({ success: true, data: ticket }) : res.status(404).json({ success: false, message: 'Ticket not found' });
  } catch (_) { return res.status(503).json({ success: false, message: 'Unable to add comment' }); }
};

// Expose only names and IDs of eligible active support agents. The actor must
// have the ticket assign action as well as view; no general directory grant is
// inferred. Role and field types are checked to reject malformed legacy data.
const getTicketAgents = async (req, res) => {
  try {
    const candidate = { _id: req.user._id, role: 'ticket_support_product_developer', isWork: true, userDeleted: false };
    const decision = await resolvePermission({ user: candidate, moduleKey: 'ticket_support', actionKey: 'edit' });
    if (!decision.allowed) return res.status(decision.status === 503 ? 503 : 403).json({ success: false, message: 'Agent authorization unavailable' });
    const agents = await User.find({ role: 'ticket_support_product_developer', isWork: true, userDeleted: false, $expr: { $and: [{ $eq: [{ $type: '$role' }, 'string'] }, { $eq: [{ $type: '$isWork' }, 'bool'] }, { $eq: [{ $type: '$userDeleted' }, 'bool'] }] } }).select('name').lean();
    return res.json({ success: true, data: agents });
  } catch (_) { return res.status(503).json({ success: false, message: 'Agent directory unavailable' }); }
};

const assignTicket = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id) || !req.body || Object.keys(req.body).some((key) => key !== 'agentId') || !mongoose.isObjectIdOrHexString(req.body.agentId)) return res.status(400).json({ success: false, message: 'A valid ticket and agent ID are required' });
  if (!resolveScopePolicy(req.user, 'ticket').allowed) return res.status(403).json({ success: false, message: 'Unsupported resource scope' });
  let session;
  try {
    const decision = await resolvePermission({ user: { _id: req.body.agentId, role: 'ticket_support_product_developer', isWork: true, userDeleted: false }, moduleKey: 'ticket_support', actionKey: 'edit' });
    if (!decision.allowed) return res.status(decision.status === 503 ? 503 : 403).json({ success: false, message: 'Agent authorization unavailable' });
    session = await mongoose.startSession(); let result;
    await session.withTransaction(async () => {
      // Writing the User guard conflicts with concurrent deactivation, deletion
      // or role change, so eligibility is rechecked on transaction retry.
      const agent = await User.findOneAndUpdate({ _id: req.body.agentId, role: 'ticket_support_product_developer', isWork: true, userDeleted: false, $expr: { $and: [{ $eq: [{ $type: '$role' }, 'string'] }, { $eq: [{ $type: '$isWork' }, 'bool'] }, { $eq: [{ $type: '$userDeleted' }, 'bool'] }] } }, { $inc: { assignmentGuardVersion: 1 } }, { session, new: true, timestamps: false });
      if (!agent) throw Object.assign(new Error('Eligible support agent not found'), { statusCode: 404 });
      result = await Ticket.findOneAndUpdate(scopedIdQuery(req.user, 'ticket', req.params.id), { $set: { assignedAgent: agent._id } }, { session, new: true, runValidators: true });
      if (!result) throw Object.assign(new Error('Ticket not found'), { statusCode: 404 });
    });
    return res.json({ success: true, data: result });
  } catch (error) {
    return res.status(error.statusCode || 503).json({ success: false, message: error.statusCode ? error.message : 'Ticket assignment unavailable' });
  } finally { if (session) await session.endSession(); }
};

module.exports = { createTicket, getTicketCount, getAllTickets, getTicket, updateTicketStatus, addTicketComment, getTicketAgents, assignTicket };
