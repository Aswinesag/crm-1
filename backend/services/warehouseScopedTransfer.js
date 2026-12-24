const mongoose = require('mongoose');
const crypto = require('crypto');
const User = require('../models/User');
const Warehouse = require('../models/Warehouse');
const Membership = require('../models/WarehouseMembership');
const InventoryBalance = require('../models/InventoryBalance');
const Receipt = require('../models/InventoryMutationReceipt');
const { models, transfer } = require('./canonicalInventoryService');

const error = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const identity = (field) => ({ $eq: [{ $type: `$${field}` }, 'objectId'] });
const allowedFields = new Set(['itemType', 'item', 'sourceWarehouse', 'destinationWarehouse', 'quantity', 'reason', 'notes', 'requestId']);

const requireBalanceIndex = async () => {
  // Without the unique balance index, another (including administrative)
  // writer could create a duplicate destination balance concurrently.
  let indexes;
  try { indexes = await InventoryBalance.collection.indexes(); } catch (_) { throw error(503, 'Inventory balance uniqueness is unavailable'); }
  if (!indexes.some((index) => index.unique === true && !index.sparse && !index.partialFilterExpression && JSON.stringify(index.key) === JSON.stringify({ itemType: 1, item: 1, warehouse: 1 }))) throw error(503, 'Inventory balance uniqueness is unavailable');
};

const lockCurrentActor = async (actor, sessionVersion, session) => {
    if (!Number.isSafeInteger(sessionVersion) || sessionVersion < 0) throw error(401, 'Session no longer active');
    const version = sessionVersion === 0 ? { $or: [{ sessionVersion: 0 }, { sessionVersion: { $exists: false } }] } : { sessionVersion };
    const current = await User.findOneAndUpdate({ _id: actor._id, role: actor.role, isWork: { $ne: false }, userDeleted: { $ne: true }, ...version, $expr: { $and: [{ $eq: [{ $type: '$role' }, 'string'] }, { $in: [{ $type: '$isWork' }, ['bool', 'missing']] }, { $in: [{ $type: '$userDeleted' }, ['bool', 'missing']] }, { $in: [{ $type: '$sessionVersion' }, ['int', 'long', 'double', 'missing']] }] } }, { $inc: { assignmentGuardVersion: 1 } }, { session, new: true, timestamps: false });
    if (!current) throw error(401, 'Session no longer active');
};

const lockScopedResources = async ({ actor, sessionVersion, warehouses, itemType, itemId }, session) => {
    await lockCurrentActor(actor, sessionVersion, session);
    for (const id of warehouses.map((value) => value.toLowerCase()).sort()) {
      // Membership changes write the same User and Warehouse guards, so a
      // revoked or changed assignment conflicts and is rechecked on retry.
      const warehouse = await Warehouse.findOneAndUpdate({ _id: id, status: 'Active' }, { $inc: { __v: 1 } }, { session, new: true, timestamps: false });
      if (!warehouse) throw error(404, 'Warehouse not available');
      const membership = await Membership.findOne({ _id: `${String(actor._id).toLowerCase()}:${id}`, user: actor._id, warehouse: id, $expr: { $and: [identity('user'), identity('warehouse')] } }).session(session).lean();
      if (!membership) throw error(404, 'Warehouse not available');
    }
    // Write the referenced item so concurrent status changes or deletion
    // conflict with the transaction rather than invalidating a stale read.
    const item = await models[itemType].findOneAndUpdate({ _id: itemId, status: 'Active' }, { $inc: { __v: 1 } }, { session, new: true, timestamps: false });
    if (!item) throw error(404, 'Inventory item not available');
    return item;
};

const scopedTransfer = async (body, actor, sessionVersion, { companyWide = false } = {}) => {
  if (!body || Array.isArray(body) || typeof body !== 'object' || (!companyWide && Object.keys(body).some((key) => !allowedFields.has(key))) || typeof body.itemType !== 'string' || !Object.hasOwn(models, body.itemType) || !['item', 'sourceWarehouse', 'destinationWarehouse'].every((key) => typeof body[key] === 'string' && mongoose.isObjectIdOrHexString(body[key])) || !['number', 'string'].includes(typeof body.quantity) || !Number.isFinite(Number(body.quantity)) || Number(body.quantity) <= 0 || (!companyWide && ['reason', 'notes'].some((key) => body[key] !== undefined && typeof body[key] !== 'string')) || typeof body.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.requestId)) throw error(400, 'Invalid transfer request');
  if (body.sourceWarehouse.toLowerCase() === body.destinationWarehouse.toLowerCase()) throw error(400, 'Source and destination must differ');
  if (!Number.isSafeInteger(sessionVersion) || sessionVersion < 0) throw error(401, 'Session no longer active');
  // Concurrent transfers by different actors must not create duplicate
  // destination balances, including on the company-wide path.
  await requireBalanceIndex();
  const input = { itemType: body.itemType, item: body.item.toLowerCase(), sourceWarehouse: body.sourceWarehouse.toLowerCase(), destinationWarehouse: body.destinationWarehouse.toLowerCase(), quantity: Number(body.quantity), reason: String(body.reason || '').trim(), notes: String(body.notes || '').trim(), ...(companyWide ? { referenceType: String(body.referenceType || 'Manual').trim(), referenceId: String(body.referenceId || '').trim() } : {}) };
  // Fingerprint the supplied material fields in a fixed order. Preserve their
  // values/types so a changed request cannot silently reuse an old key.
  const material = { operation: 'transfer', itemType: body.itemType, item: body.item, sourceWarehouse: body.sourceWarehouse, destinationWarehouse: body.destinationWarehouse, quantity: body.quantity, reason: body.reason ?? null, notes: body.notes ?? null, referenceType: body.referenceType ?? null, referenceId: body.referenceId ?? null };
  const request = `sha256:${crypto.createHash('sha256').update(JSON.stringify(material)).digest('hex')}`;
  const id = `${String(actor._id).toLowerCase()}:transfer:${body.requestId.toLowerCase()}`;
  const authorizeTransaction = async (session) => {
    const warehouseIds = [input.sourceWarehouse, input.destinationWarehouse].sort();
    if (companyWide) {
      await lockCurrentActor(actor, sessionVersion, session);
      for (const id of warehouseIds) {
        if (!await Warehouse.findOneAndUpdate({ _id: id, status: 'Active' }, { $inc: { __v: 1 } }, { session, new: true, timestamps: false })) throw error(404, 'Warehouse not available');
      }
      if (!await models[input.itemType].findOneAndUpdate({ _id: input.item, status: 'Active' }, { $inc: { __v: 1 } }, { session, new: true, timestamps: false })) throw error(404, 'Inventory item not available');
      return;
    }
    await lockScopedResources({ actor, sessionVersion, warehouses: warehouseIds, itemType: input.itemType, itemId: input.item }, session);
    // Deferred import avoids the service cycle: assignment management reuses
    // the actor guard exported by this module. Acquire in deterministic order.
    const { lockActiveAssignment } = require('./warehouseItemAssignmentService');
    for (const warehouse of warehouseIds) await lockActiveAssignment({ warehouse, itemType: input.itemType, item: input.item }, session);
  };
  const findReplay = async (session) => {
    const existing = await Receipt.findById(id).session(session).lean();
    if (!existing) return null;
    if (existing.request !== request) throw error(409, 'Request ID was already used for a different transfer');
    return { ...existing.result, replayed: true };
  };
  const recordResult = async (session, result) => Receipt.create([{ _id: id, request, result: JSON.parse(JSON.stringify(result)) }], { session });
  return transfer(input, actor._id, { authorizeTransaction, findReplay, recordResult, strictIdentity: !companyWide });
};
module.exports = { scopedTransfer, requireBalanceIndex, lockScopedResources, lockCurrentActor };
