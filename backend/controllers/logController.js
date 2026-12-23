const mongoose = require('mongoose');
const ActivityLog = require('../models/ActivityLog');
const Lead = require('../models/Lead');
const { scopeFor } = require('../services/leadAccessService');
const { resolvePermission } = require('../services/authorizationService');
const { resolveScopePolicy } = require('../services/resourceScopeService');

// These stages execute on MongoDB; no collection-wide Lead ID list is loaded.
const visibleLogPipeline = async (user) => {
  const policy = resolveScopePolicy(user, 'activity_log');
  if (!policy.allowed) throw Object.assign(new Error('Unsupported resource scope'), { status: 403 });
  if (policy.policy === 'company_wide') return { stages: [], companyWide: true };
  const decision = await resolvePermission({ user, moduleKey: 'leads', actionKey: 'view' });
  if (decision.status === 503) throw Object.assign(new Error('Lead authorization unavailable'), { status: 503 });
  const stages = [];
  if (decision.allowed) {
    const lookup = (name, variable, expression) => ({ $lookup: {
      from: Lead.collection.name, let: variable,
      pipeline: [{ $match: scopeFor(user, true) }, { $match: { $expr: expression } }, { $project: { _id: 1 } }], as: name,
    } });
    stages.push(lookup('__visibleSingle', { ref: '$leadId' }, { $eq: ['$_id', '$$ref'] }));
    stages.push(lookup('__visibleBulk', { refs: { $cond: [{ $isArray: '$leadIds' }, '$leadIds', []] } }, { $in: ['$_id', '$$refs'] }));
  } else {
    stages.push({ $set: { __visibleSingle: [], __visibleBulk: [] } });
  }
  const single = { $gt: [{ $size: '$__visibleSingle' }, 0] };
  const validBulk = { $or: [
    { $eq: [{ $ifNull: ['$leadIds', null] }, null] },
    { $and: [{ $isArray: '$leadIds' }, { $setIsSubset: [{ $cond: [{ $isArray: '$leadIds' }, '$leadIds', []] }, '$__visibleBulk._id'] }] },
  ] };
  stages.push({ $match: { $expr: { $and: [
    { $or: [{ $eq: ['$userId', policy.actorId] }, single] },
    { $or: [{ $eq: [{ $ifNull: ['$leadId', null] }, null] }, single] }, validBulk,
  ] } } });
  stages.push({ $unset: ['__visibleSingle', '__visibleBulk'] });
  return { stages, companyWide: false };
};

const errorResponse = (res, error, fallback) => res.status(error.status || 500).json({
  success: false, message: error.status === 503 ? 'Authorization service unavailable' : error.status === 403 ? 'Unsupported resource scope' : fallback,
});

const getLogs = async (req, res) => {
  try {
    const { stages } = await visibleLogPipeline(req.user);
    const data = await ActivityLog.aggregate([...stages, { $sort: { createdAt: -1 } }, { $limit: 100 }]);
    res.json({ success: true, data });
  } catch (error) { errorResponse(res, error, 'Unable to load activity logs'); }
};

const markAllLogsAsRead = async (req, res) => {
  try {
    const { stages, companyWide } = await visibleLogPipeline(req.user);
    if (companyWide) {
      const result = await ActivityLog.updateMany({ readBy: { $ne: req.user._id } }, { $addToSet: { readBy: req.user._id } });
      return res.json({ success: true, message: 'All visible logs marked as read', modifiedCount: result.modifiedCount });
    }
    // Stream candidate IDs; recheck each inside a transaction. Writing the
    // referenced Leads makes concurrent ownership changes conflict safely.
    const cursor = ActivityLog.aggregate([...stages, { $match: { readBy: { $ne: new mongoose.Types.ObjectId(String(req.user._id)) } } }, { $project: { _id: 1 } }]).cursor({ batchSize: 50 });
    let modifiedCount = 0;
    try {
      for await (const candidate of cursor) {
        const session = await mongoose.startSession();
        try {
          let changed = 0;
          await session.withTransaction(async () => {
            changed = 0;
            const [log] = await ActivityLog.aggregate([{ $match: { _id: candidate._id } }, ...stages, { $limit: 1 }]).session(session);
            if (!log) return;
            const refs = [...new Set([log.leadId, ...(Array.isArray(log.leadIds) ? log.leadIds : [])].filter(Boolean).map(String))];
            if (refs.length) {
              const lock = await Lead.updateMany({ $and: [scopeFor(req.user, true), { _id: { $in: refs } }] }, { $inc: { scopeGuardVersion: 1 } }, { session, timestamps: false });
              if (lock.matchedCount !== refs.length) throw new Error('Referenced Lead visibility changed');
            }
            const result = await ActivityLog.updateOne({ _id: candidate._id, readBy: { $ne: req.user._id } }, { $addToSet: { readBy: req.user._id } }, { session });
            changed = result.modifiedCount;
          });
          modifiedCount += changed;
        } finally { await session.endSession(); }
      }
    } finally { await cursor.close(); }
    res.json({ success: true, message: 'All visible logs marked as read', modifiedCount });
  } catch (error) { errorResponse(res, error, 'Unable to mark logs as read'); }
};

module.exports = { getLogs, markAllLogsAsRead };
