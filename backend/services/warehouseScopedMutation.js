const mongoose = require('mongoose');
const Receipt = require('../models/InventoryMutationReceipt');
const Category = require('../models/Category');
const Unit = require('../models/Unit');
const { models, stockIn, stockOut, audit } = require('./canonicalInventoryService');
const { requireBalanceIndex, lockScopedResources } = require('./warehouseScopedTransfer');
const { lockActiveAssignment } = require('./warehouseItemAssignmentService');

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const fields = new Set(['itemType', 'item', 'warehouse', 'quantity', 'physicalQuantity', 'reason', 'notes', 'requestId']);
const scopedMutation = async (operation, body, actor, sessionVersion) => {
  const numberField = operation === 'audit' ? 'physicalQuantity' : 'quantity';
  if (!['stockIn', 'stockOut', 'audit'].includes(operation) || !body || Array.isArray(body) || typeof body !== 'object' || Object.keys(body).some((key) => !fields.has(key)) || typeof body.itemType !== 'string' || !Object.hasOwn(models, body.itemType) || !['item', 'warehouse'].every((key) => typeof body[key] === 'string' && mongoose.isObjectIdOrHexString(body[key])) || !['number', 'string'].includes(typeof body[numberField]) || String(body[numberField]).trim() === '' || !Number.isFinite(Number(body[numberField])) || (operation === 'audit' ? Number(body[numberField]) < 0 : Number(body[numberField]) <= 0) || (operation === 'audit' ? body.quantity !== undefined : body.physicalQuantity !== undefined) || ['reason', 'notes'].some((key) => body[key] !== undefined && typeof body[key] !== 'string') || (operation === 'audit' && !String(body.reason || '').trim()) || typeof body.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.requestId)) throw fail(400, 'Invalid inventory request');
  if ((body.reason || '').length > 250 || (body.notes || '').length > 1000) throw fail(400, 'Invalid inventory request');
  if (!Number.isSafeInteger(sessionVersion) || sessionVersion < 0) throw fail(401, 'Session no longer active');
  await requireBalanceIndex();
  const input = { itemType: body.itemType, item: body.item.toLowerCase(), warehouse: body.warehouse.toLowerCase(), [numberField]: Number(body[numberField]), reason: String(body.reason || '').trim(), notes: String(body.notes || '').trim() };
  const request = JSON.stringify({ operation, ...input }); const id = `${String(actor._id).toLowerCase()}:${body.requestId.toLowerCase()}`;
  const authorizeTransaction = async (session) => {
    const item = await lockScopedResources({ actor, sessionVersion, warehouses: [input.warehouse], itemType: input.itemType, itemId: input.item }, session);
    // The approved relationship defines which items a warehouse may manage;
    // historical balances alone are not converted into assignments.
    await lockActiveAssignment(input, session);
    // Validate the persisted scalar relationships, not client-supplied unit
    // or category claims. Writes conflict with concurrent master changes.
    const valid = await models[input.itemType].exists({ _id: item._id, $expr: { $and: [{ $eq: [{ $type: '$category' }, 'objectId'] }, { $eq: [{ $type: '$unit' }, 'objectId'] }] } }).session(session);
    if (!valid) throw fail(404, 'Inventory item not available');
    const category = await Category.findOneAndUpdate({ _id: item.category, status: 'Active' }, { $inc: { __v: 1 } }, { session, new: true, timestamps: false });
    const unit = await Unit.findOneAndUpdate({ _id: item.unit, status: 'Active' }, { $inc: { __v: 1 } }, { session, new: true, timestamps: false });
    if (!category || !unit) throw fail(404, 'Inventory item not available');
  };
  const findReplay = async (session) => {
    const existing = await Receipt.findById(id).session(session).lean();
    if (!existing) return null;
    if (existing.request !== request) throw fail(409, 'Request ID was already used for a different operation');
    return { ...existing.result, replayed: true };
  };
  const recordResult = async (session, result) => Receipt.create([{ _id: id, request, result: JSON.parse(JSON.stringify(result)) }], { session });
  const service = { stockIn, stockOut, audit }[operation];
  return service(input, actor._id, { authorizeTransaction, findReplay, recordResult, strictIdentity: true, allowInitialBalance: operation === 'stockIn' });
};
module.exports = { scopedMutation };
