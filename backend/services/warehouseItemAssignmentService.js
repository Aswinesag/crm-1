const mongoose = require('mongoose');
const Assignment = require('../models/WarehouseItemAssignment');
const Warehouse = require('../models/Warehouse');
const { models } = require('./canonicalInventoryService');
const { lockCurrentActor } = require('./warehouseScopedTransfer');

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const validId = (value) => typeof value === 'string' && mongoose.isObjectIdOrHexString(value);
const validType = (value) => typeof value === 'string' && Object.hasOwn(models, value);
const assignmentKey = (warehouse, itemType, item) => `${warehouse.toLowerCase()}:${itemType}:${item.toLowerCase()}`;
const scalar = (field, type) => ({ $eq: [{ $type: `$${field}` }, type] });
const identity = (warehouse, itemType, item) => ({
  _id: assignmentKey(warehouse, itemType, item), warehouse, itemType, item,
  $expr: { $and: [scalar('warehouse', 'objectId'), scalar('item', 'objectId'), scalar('itemType', 'string'), scalar('status', 'string')] },
});
// Include malformed string representations in the ambiguity check. They are
// not accepted as trusted assignments, but must not be silently duplicated.
const relationshipFilter = (warehouse, itemType, item) => ({
  warehouse: { $in: [new mongoose.Types.ObjectId(warehouse), new RegExp(`^${warehouse}$`, 'i')] },
  itemType,
  item: { $in: [new mongoose.Types.ObjectId(item), new RegExp(`^${item}$`, 'i')] },
});
const parse = (warehouse, body) => {
  if (!validId(warehouse) || !body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !['itemType', 'item', 'reason'].includes(key)) || !validType(body.itemType) || !validId(body.item) || (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 250))) throw fail(400, 'Invalid assignment request');
  return { warehouse: warehouse.toLowerCase(), itemType: body.itemType, item: body.item.toLowerCase(), reason: (body.reason || '').trim() };
};
const change = async (action, warehouse, body, actor, sessionVersion) => {
  const input = parse(warehouse, body); const filter = identity(input.warehouse, input.itemType, input.item);
  const session = await mongoose.startSession(); let data;
  try {
    await session.withTransaction(async () => {
      await lockCurrentActor(actor, sessionVersion, session);
      // Creation/reactivation must conflict with concurrent status/deletion.
      if (action !== 'deactivate') {
        const wh = await Warehouse.findOneAndUpdate({ _id: input.warehouse, status: 'Active' }, { $inc: { __v: 1 } }, { session, new: true, timestamps: false });
        const item = await models[input.itemType].findOneAndUpdate({ _id: input.item, status: 'Active' }, { $inc: { __v: 1 } }, { session, new: true, timestamps: false });
        if (!wh || !item) throw fail(404, 'Warehouse or item unavailable');
      }
      const existing = await Assignment.findById(filter._id).session(session).lean();
      const related = await Assignment.collection.find(relationshipFilter(input.warehouse, input.itemType, input.item), { session, projection: { _id: 1 } }).limit(2).toArray();
      if (related.length > 1 || related.some((record) => record._id !== filter._id)) throw fail(409, 'Assignment requires reconciliation');
      if (action === 'create') {
        if (existing) throw fail(409, 'Assignment already exists');
        [data] = await Assignment.create([{ ...input, _id: filter._id, createdBy: actor._id, updatedBy: actor._id }], { session });
        return;
      }
      if (!existing) throw fail(404, 'Assignment not found');
      if (action === 'deactivate' && existing.status === 'Inactive') {
        data = await Assignment.findOne(filter).session(session).select('-guardVersion');
        if (!data) throw fail(409, 'Assignment requires reconciliation');
        return;
      }
      const update = action === 'deactivate'
        ? { status: 'Inactive', updatedBy: actor._id, deactivatedBy: actor._id, deactivatedAt: new Date(), reason: input.reason }
        : { status: 'Active', updatedBy: actor._id, deactivatedBy: null, deactivatedAt: null, reason: input.reason };
      data = await Assignment.findOneAndUpdate({ ...filter, status: action === 'deactivate' ? 'Active' : 'Inactive' }, { $set: update, $inc: { guardVersion: 1 } }, { session, new: true, runValidators: true });
      if (!data) throw fail(409, 'Assignment is unavailable or already in that state');
    });
    return data;
  } finally { await session.endSession(); }
};
const lockActiveAssignment = async ({ warehouse, itemType, item }, session) => {
  const related = await Assignment.collection.find(relationshipFilter(warehouse, itemType, item), { session, projection: { _id: 1 } }).limit(2).toArray();
  if (related.length !== 1 || related[0]._id !== assignmentKey(warehouse, itemType, item)) throw fail(404, 'Inventory item not available');
  const record = await Assignment.findOneAndUpdate({ ...identity(warehouse, itemType, item), status: 'Active' }, { $inc: { guardVersion: 1 } }, { session, new: true, timestamps: false });
  if (!record) throw fail(404, 'Inventory item not available');
};
module.exports = { assignmentKey, identity, relationshipFilter, validId, validType, parse, change, lockActiveAssignment };
