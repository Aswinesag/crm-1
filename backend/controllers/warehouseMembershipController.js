const mongoose = require('mongoose');
const User = require('../models/User');
const Warehouse = require('../models/Warehouse');
const Membership = require('../models/WarehouseMembership');
const { resourceAccessProfile } = require('../services/resourceScopeService');

const valid = mongoose.isObjectIdOrHexString;
const keyFor = (user, warehouse) => `${String(user).toLowerCase()}:${String(warehouse).toLowerCase()}`;
const actorFilter = (user) => ({ user: user._id, $expr: { $and: [{ $eq: [{ $type: '$user' }, 'objectId'] }, { $eq: [{ $type: '$warehouse' }, 'objectId'] }] } });

// Every request reads memberships from the database; client filters and role
// names never establish a warehouse entitlement. No contact fields are exposed.
const visibleWarehouses = async (req, res) => {
  if (resourceAccessProfile(req.user) === 'established') return require('./productSettingsController').warehouse.list(req, res);
  try {
    const memberships = await Membership.find(actorFilter(req.user)).select('warehouse').lean();
    const ids = memberships.filter((row) => row._id === keyFor(req.user._id, row.warehouse)).map((row) => row.warehouse);
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 10));
    const search = String(req.query.search || req.query.keyword || '').trim().slice(0, 120).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const filter = { _id: { $in: ids }, ...(search ? { $or: ['warehouseCode', 'warehouseName', 'location'].map((field) => ({ [field]: { $regex: search, $options: 'i' } })) } : {}) };
    const [data, totalRecords] = await Promise.all([Warehouse.find(filter).select('warehouseCode warehouseName location status').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), Warehouse.countDocuments(filter)]);
    return res.json({ success: true, data, totalRecords, currentPage: page, totalPages: Math.max(1, Math.ceil(totalRecords / limit)) });
  } catch (_) { return res.status(503).json({ success: false, message: 'Warehouse scope unavailable' }); }
};

const visibleWarehouse = async (req, res) => {
  if (resourceAccessProfile(req.user) === 'established') return require('./productSettingsController').warehouse.get(req, res);
  if (!valid(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid warehouse ID' });
  try {
    const membership = await Membership.findOne({ ...actorFilter(req.user), _id: keyFor(req.user._id, req.params.id), warehouse: req.params.id }).lean();
    const data = membership && await Warehouse.findById(req.params.id).select('warehouseCode warehouseName location status').lean();
    return data ? res.json({ success: true, data }) : res.status(404).json({ success: false, message: 'Warehouse not found' });
  } catch (_) { return res.status(503).json({ success: false, message: 'Warehouse scope unavailable' }); }
};

const listMembers = async (req, res) => {
  if (!valid(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid warehouse ID' });
  try {
    if (!await Warehouse.exists({ _id: req.params.id })) return res.status(404).json({ success: false, message: 'Warehouse not found' });
    const rows = await Membership.find({ warehouse: req.params.id, $expr: { $and: [{ $eq: [{ $type: '$warehouse' }, 'objectId'] }, { $eq: [{ $type: '$user' }, 'objectId'] }] } }).select('user').lean();
    return res.json({ success: true, data: rows.map((row) => String(row.user)) });
  } catch (_) { return res.status(503).json({ success: false, message: 'Memberships unavailable' }); }
};

const changeMembership = (grant) => async (req, res) => {
  if (!valid(req.params.id) || !valid(req.params.userId) || (req.body && Object.keys(req.body).length)) return res.status(400).json({ success: false, message: 'Invalid warehouse membership request' });
  if (String(req.params.userId).toLowerCase() === String(req.user._id).toLowerCase()) return res.status(403).json({ success: false, message: 'Self-assignment is not permitted' });
  let session; let changed = false;
  try {
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      changed = false;
      // Both guards write the actual referenced documents, making concurrent
      // warehouse deletion and target account state changes conflict.
      const warehouse = await Warehouse.findOneAndUpdate({ _id: req.params.id }, { $inc: { __v: 1 } }, { new: true, session });
      if (!warehouse) throw Object.assign(new Error('Warehouse not found'), { statusCode: 404 });
      const target = await User.findOneAndUpdate({ _id: req.params.userId, ...(grant ? { isWork: true, userDeleted: false, $expr: { $and: [{ $eq: [{ $type: '$isWork' }, 'bool'] }, { $eq: [{ $type: '$userDeleted' }, 'bool'] }] } } : {}) }, { $inc: { assignmentGuardVersion: 1 } }, { session, new: true, timestamps: false });
      if (!target) throw Object.assign(new Error('Eligible user not found'), { statusCode: 404 });
      const membershipId = keyFor(target._id, warehouse._id);
      if (grant) {
        const existing = await Membership.findById(membershipId).session(session);
        if (existing && (String(existing.user) !== String(target._id) || String(existing.warehouse) !== String(warehouse._id))) throw Object.assign(new Error('Membership requires reconciliation'), { statusCode: 409 });
        if (!existing) { await Membership.create([{ _id: membershipId, user: target._id, warehouse: warehouse._id, assignedBy: req.user._id }], { session }); changed = true; }
      } else {
        const deleted = await Membership.deleteOne({ _id: membershipId, user: target._id, warehouse: warehouse._id }, { session }); changed = deleted.deletedCount === 1;
      }
      if (changed) {
        const updated = await User.updateOne({ _id: target._id }, { $inc: { sessionVersion: 1 } }, { session });
        if (updated.matchedCount !== 1) throw new Error('User changed');
      }
    });
    if (changed) req.app?.get('socketSecurity')?.revokeUser(req.params.userId);
    return res.json({ success: true, changed });
  } catch (error) { return res.status(error.statusCode || 503).json({ success: false, message: error.statusCode ? error.message : 'Membership change unavailable' }); }
  finally { if (session) await session.endSession(); }
};

module.exports = { visibleWarehouses, visibleWarehouse, listMembers, grantMembership: changeMembership(true), revokeMembership: changeMembership(false) };
