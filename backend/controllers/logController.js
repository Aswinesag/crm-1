const ActivityLog = require('../models/ActivityLog');
const Lead = require('../models/Lead');

const visibleLogQuery = async (user) => {
  if (['Super Admin', 'Admin'].includes(user.role)) return {};
  const leadQuery = user.role === 'Coordinator'
    ? { $or: [{ coordinator_id: user._id }, { createdBy: user.name }] }
    : { $or: [{ engineer_id: user._id }, { assignedTo: user.name }] };
  const leads = await Lead.find(leadQuery).select('_id').lean();
  return { $or: [{ userId: user._id }, { leadId: { $in: leads.map((lead) => lead._id) } }] };
};

const getLogs = async (req, res) => {
  try {
    const query = await visibleLogQuery(req.user);
    const data = await ActivityLog.find(query).sort('-createdAt').limit(100).lean();
    res.json({ success: true, data });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to load activity logs' }); }
};

const markAllLogsAsRead = async (req, res) => {
  try {
    const query = await visibleLogQuery(req.user);
    const result = await ActivityLog.updateMany({ ...query, readBy: { $ne: req.user._id } }, { $addToSet: { readBy: req.user._id } });
    res.json({ success: true, message: 'All visible logs marked as read', modifiedCount: result.modifiedCount });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to mark logs as read' }); }
};

module.exports = { getLogs, markAllLogsAsRead };
