const path = require('path');
const mongoose = require('mongoose');
const Ticket = require('../models/Ticket');
const TicketAttachment = require('../models/TicketAttachment');
const { scopedIdQuery, resolveScopePolicy } = require('../services/resourceScopeService');

const detectMime = (buffer) => {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (buffer.length >= 3 && buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  return null;
};
const filenameFor = (name) => path.basename(String(name || '').replace(/\\/g, '/')).replace(/[\x00-\x1f\x7f"\\]/g, '_').slice(0, 160) || 'attachment';
const validIds = (req) => mongoose.isObjectIdOrHexString(req.params.id) && (!req.params.attachmentId || mongoose.isObjectIdOrHexString(req.params.attachmentId));
const fail = (res, status, message) => res.status(status).json({ success: false, message });
const checkParent = async (req, res, next) => {
  if (!validIds(req)) return fail(res, 400, 'Invalid ticket or attachment ID');
  if (!resolveScopePolicy(req.user, 'ticket').allowed) return fail(res, 403, 'Unsupported resource scope');
  try {
    const ticket = await Ticket.findOne(scopedIdQuery(req.user, 'ticket', req.params.id)).select('_id');
    if (!ticket) return fail(res, 404, 'Ticket not found');
    return next();
  } catch (_) { return fail(res, 503, 'Attachment service unavailable'); }
};

// Recheck the parent and attachment in one database operation: authorization
// from the earlier middleware alone can be stale after ticket reassignment.
const scopedAttachments = (req, attachmentId) => [
  { $match: scopedIdQuery(req.user, 'ticket', req.params.id) },
  { $lookup: {
    from: TicketAttachment.collection.name,
    localField: '_id', foreignField: 'ticket',
    pipeline: [
      { $match: { ...(attachmentId ? { _id: new mongoose.Types.ObjectId(attachmentId) } : {}), $expr: { $eq: [{ $type: '$ticket' }, 'objectId'] } } },
      { $project: { filename: 1, mime: 1, size: 1, createdAt: 1, uploadedBy: 1, ...(attachmentId ? { bytes: 1 } : {}) } },
    ], as: 'attachments',
  } },
  { $project: { attachments: 1 } },
];

const list = async (req, res) => {
  try {
    const [ticket] = await Ticket.aggregate(scopedAttachments(req));
    if (!ticket) return fail(res, 404, 'Ticket not found');
    return res.json({ success: true, data: ticket.attachments });
  } catch (_) { return fail(res, 503, 'Attachment service unavailable'); }
};

const upload = async (req, res) => {
  if (!req.file || Object.keys(req.body || {}).length) return fail(res, 400, 'One file and no additional fields are required');
  const mime = detectMime(req.file.buffer);
  if (!mime || mime !== req.file.mimetype) return fail(res, 400, 'Only valid PNG, JPEG and PDF files are supported');
  let session;
  try {
    session = await mongoose.startSession(); let result;
    await session.withTransaction(async () => {
      // This write conflicts with concurrent reassignment, forcing a fresh
      // scoped check on transaction retry instead of trusting the prior read.
      const ticket = await Ticket.findOneAndUpdate(scopedIdQuery(req.user, 'ticket', req.params.id), { $inc: { __v: 1 } }, { session, new: true, timestamps: false });
      if (!ticket || !mongoose.isObjectIdOrHexString(ticket.user)) throw Object.assign(new Error('Ticket not found'), { statusCode: 404 });
      [result] = await TicketAttachment.create([{ ticket: ticket._id, owner: ticket.user, uploadedBy: req.user._id, bytes: req.file.buffer, filename: filenameFor(req.file.originalname), mime, size: req.file.size }], { session });
    });
    return res.status(201).json({ success: true, data: { _id: result._id, filename: result.filename, mime: result.mime, size: result.size, createdAt: result.createdAt, uploadedBy: result.uploadedBy } });
  } catch (error) { return fail(res, error.statusCode || 503, error.statusCode ? error.message : 'Unable to store attachment'); }
  finally { if (session) await session.endSession(); }
};

const download = async (req, res) => {
  try {
    const [ticket] = await Ticket.aggregate(scopedAttachments(req, req.params.attachmentId));
    const entry = ticket?.attachments?.[0];
    if (!entry) return fail(res, 404, 'Attachment not found');
    // Aggregation results bypass Mongoose document casting: MongoDB binary
    // values can arrive as BSON Binary rather than a Node Buffer.
    const bytes = Buffer.isBuffer(entry.bytes) ? entry.bytes : entry.bytes?._bsontype === 'Binary' ? entry.bytes.value(true) : null;
    if (!Buffer.isBuffer(bytes) || bytes.length !== entry.size || bytes.length > 5 * 1024 * 1024) throw new Error('Invalid attachment');
    res.set({ 'Content-Type': entry.mime, 'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    return res.send(bytes);
  } catch (_) { return fail(res, 404, 'Attachment not found'); }
};

const remove = async (req, res) => {
  let session; let entry;
  try {
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const ticket = await Ticket.findOneAndUpdate(scopedIdQuery(req.user, 'ticket', req.params.id), { $inc: { __v: 1 } }, { session, new: true, timestamps: false });
      if (!ticket) throw Object.assign(new Error('Ticket not found'), { statusCode: 404 });
      entry = await TicketAttachment.findOneAndDelete({ _id: req.params.attachmentId, ticket: ticket._id }, { session });
      if (!entry) throw Object.assign(new Error('Attachment not found'), { statusCode: 404 });
    });
    return res.json({ success: true });
  } catch (error) { return fail(res, error.statusCode || 503, error.statusCode ? error.message : 'Unable to delete attachment'); }
  finally { if (session) await session.endSession(); }
};

module.exports = { checkParent, list, upload, download, remove };
