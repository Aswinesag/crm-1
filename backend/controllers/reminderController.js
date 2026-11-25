const mongoose = require('mongoose');
const Reminder = require('../models/Reminder');
const Lead = require('../models/Lead');
const User = require('../models/User');
const sendEmail = require('../utils/sendEmail');

const getReminders = async (req, res) => {
  try {
    const query = ['Super Admin', 'Admin'].includes(req.user.role) ? {} : { userId: req.user._id };
    const data = await Reminder.find(query).sort('date').lean();
    res.json({ success: true, data, message: 'Reminders fetched successfully' });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to load reminders' }); }
};

const addReminder = async (req, res) => {
  try {
    const { title, description, date, leadId, engineerIds, customerEmails, gmeetLink } = req.body;
    if (!String(title || '').trim() || !date || Number.isNaN(new Date(date).getTime())) return res.status(400).json({ success: false, message: 'A title and valid date are required' });
    if (leadId && !mongoose.isValidObjectId(leadId)) return res.status(400).json({ success: false, message: 'Invalid lead' });
    const reminder = await Reminder.create({ title: title.trim(), description: String(description || '').trim(), date: new Date(date), userId: req.user._id, createby: req.user.name, leadId: leadId || null, gmeetLink: String(gmeetLink || '').trim() });

    const ids = Array.isArray(engineerIds) ? engineerIds.filter(mongoose.isValidObjectId) : [];
    const users = ids.length ? await User.find({ _id: { $in: ids }, userDeleted: { $ne: true } }).select('email') : [];
    const lead = leadId ? await Lead.findById(leadId).select('email') : null;
    const supplied = Array.isArray(customerEmails) ? customerEmails : customerEmails ? [customerEmails] : [];
    const recipients = [...new Set([...users.map((user) => user.email), lead?.email, ...supplied].filter(Boolean))];
    if (recipients.length) {
      try {
        await sendEmail({ to: recipients.join(','), subject: `Reminder: ${reminder.title}`, text: `Reminder: ${reminder.title}\nWhen: ${reminder.date.toLocaleString('en-IN')}\n${reminder.description || ''}${reminder.gmeetLink ? `\nMeeting link: ${reminder.gmeetLink}` : ''}` });
      } catch (error) { console.error('Reminder email could not be sent:', error.message); }
    }
    res.status(201).json({ success: true, message: 'Reminder added successfully', reminder });
  } catch (error) { res.status(400).json({ success: false, message: error.message || 'Unable to add reminder' }); }
};

module.exports = { getReminders, addReminder };
