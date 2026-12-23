const mongoose = require('mongoose');
const Reminder = require('../models/Reminder');
const Lead = require('../models/Lead');
const User = require('../models/User');
const sendEmail = require('../utils/sendEmail');
const { resolvePermission } = require('../services/authorizationService');
const { scopeFor } = require('../services/leadAccessService');
const { scopeForResource, resolveScopePolicy, findRelated, intersect } = require('../services/resourceScopeService');

const getReminders = async (req, res) => {
  try {
    if (!resolveScopePolicy(req.user, 'reminder').allowed) return res.status(403).json({ success: false, message: 'Unsupported resource scope' });
    const query = scopeForResource(req.user, 'reminder');
    const hasLinked = await Reminder.exists(intersect(query, { leadId: { $ne: null } }));
    let allowed = false;
    if (hasLinked) {
      const decision = await resolvePermission({ user: req.user, moduleKey: 'leads', actionKey: 'view' });
      if (decision.status === 503) return res.status(503).json({ success: false, message: 'Authorization service unavailable' });
      allowed = decision.allowed;
    }
    const pipeline = [{ $match: query }];
    if (allowed) pipeline.push({ $lookup: {
      from: Lead.collection.name, let: { ref: '$leadId' },
      pipeline: [{ $match: scopeFor(req.user, true) }, { $match: { $expr: { $eq: ['$_id', '$$ref'] } } }, { $project: { _id: 1 } }],
      as: '__visibleLead',
    } });
    // A missing/null link is a historical unlinked reminder, whereas an
    // array/string link is malformed and must not become an unlinked record.
    const unlinked = { $in: [{ $type: '$leadId' }, ['missing', 'null']] };
    const visibleLink = { $and: [
      { $eq: [{ $type: '$leadId' }, 'objectId'] },
      { $gt: [{ $size: '$__visibleLead' }, 0] },
    ] };
    pipeline.push({ $match: { $expr: allowed ? { $or: [unlinked, visibleLink] } : unlinked } });
    if (allowed) pipeline.push({ $unset: '__visibleLead' });
    pipeline.push({ $sort: { date: 1 } });
    const data = await Reminder.aggregate(pipeline);
    res.json({ success: true, data, message: 'Reminders fetched successfully' });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to load reminders' }); }
};

const addReminder = async (req, res) => {
  try {
    if (!resolveScopePolicy(req.user, 'reminder').allowed) return res.status(403).json({ success: false, message: 'Unsupported resource scope' });
    const { title, description, date, leadId, engineerIds, customerEmails, gmeetLink } = req.body;
    if (!String(title || '').trim() || !date || Number.isNaN(new Date(date).getTime())) return res.status(400).json({ success: false, message: 'A title and valid date are required' });
    if (leadId && !mongoose.isValidObjectId(leadId)) return res.status(400).json({ success: false, message: 'Invalid lead' });
    let lead = null;
    if (leadId) {
      const decision = await resolvePermission({ user: req.user, moduleKey: 'leads', actionKey: 'view' });
      if (decision.status === 503) return res.status(503).json({ success: false, message: 'Authorization service unavailable' });
      if (!decision.allowed) return res.status(404).json({ success: false, message: 'Lead not found' });
      lead = await findRelated(Lead, req.user, 'lead', leadId).select('email');
      if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });
    }
    const reminder = await Reminder.create({ title: title.trim(), description: String(description || '').trim(), date: new Date(date), userId: req.user._id, createby: req.user.name, leadId: leadId || null, gmeetLink: String(gmeetLink || '').trim() });

    const ids = Array.isArray(engineerIds)
      ? [...new Set(engineerIds.filter(mongoose.isObjectIdOrHexString).map((id) => String(id).toLowerCase()))]
      : [];
    // MongoDB's ordinary equality matches array elements; additionally check
    // BSON field types so malformed historical arrays cannot pass as flags.
    const users = ids.length ? await User.find({
      _id: { $in: ids }, userDeleted: false, isWork: true,
      $expr: { $and: [{ $eq: [{ $type: '$userDeleted' }, 'bool'] }, { $eq: [{ $type: '$isWork' }, 'bool'] }] },
    }).select('email') : [];
    const supplied = Array.isArray(customerEmails) ? customerEmails : customerEmails ? [customerEmails] : [];
    const recipients = [...new Set([...users.map((user) => user.email), lead?.email, ...supplied].filter(Boolean))];
    if (recipients.length) {
      try {
        await sendEmail({ to: recipients.join(','), subject: `Reminder: ${reminder.title}`, text: `Reminder: ${reminder.title}\nWhen: ${reminder.date.toLocaleString('en-IN')}\n${reminder.description || ''}${reminder.gmeetLink ? `\nMeeting link: ${reminder.gmeetLink}` : ''}` });
      } catch (error) { console.error('Reminder email could not be sent:', error.message); }
    }
    res.status(201).json({ success: true, message: 'Reminder added successfully', reminder });
  } catch (_) { res.status(400).json({ success: false, message: 'Unable to add reminder' }); }
};

module.exports = { getReminders, addReminder };
