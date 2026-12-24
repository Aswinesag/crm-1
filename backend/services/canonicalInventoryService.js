const crypto = require("crypto");
const mongoose = require("mongoose");
const InventoryBalance = require("../models/InventoryBalance");
const InventoryTransaction = require("../models/InventoryTransaction");
const InventoryAudit = require("../models/InventoryAudit");
const Warehouse = require("../models/Warehouse");
const Product = require("../models/Product");
const RawMaterial = require("../models/RawMaterial");
const Component = require("../models/Component");

const models = { Product, RawMaterial, Component };
const positive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;
const nonnegative = (value) => Number.isFinite(Number(value)) && Number(value) >= 0;
const validateIdentity = async ({ itemType, item, warehouse, session }) => {
  if (typeof itemType !== 'string' || !Object.hasOwn(models, itemType) || !mongoose.isObjectIdOrHexString(item) || !mongoose.isObjectIdOrHexString(warehouse)) throw Object.assign(new Error("Invalid item type, item, or warehouse"), { statusCode: 400 });
  const [foundItem, foundWarehouse] = await Promise.all([models[itemType].findById(item).session(session).lean(), Warehouse.findById(warehouse).session(session).lean()]);
  if (!foundItem) throw Object.assign(new Error("Inventory item not found"), { statusCode: 404 });
  if (!foundWarehouse) throw Object.assign(new Error("Warehouse not found"), { statusCode: 404 });
};
const ledger = ({ itemType, item, warehouse, quantity, movementType, beforeQuantity, afterQuantity, batchId = "", referenceType, referenceId, reason, notes, userId }) => ({ itemType, item, warehouse, quantity, movementType, beforeQuantity, afterQuantity, batchId, referenceType: String(referenceType || "Manual").trim().slice(0, 60), referenceId: String(referenceId || "").trim().slice(0, 120), reason: String(reason || "").trim().slice(0, 250), notes: String(notes || "").trim().slice(0, 1000), performedBy: userId });

const stockIn = async (input, userId, options = {}) => {
  if (!positive(input.quantity)) throw Object.assign(new Error("Quantity must be greater than zero"), { statusCode: 400 });
  const quantity = Number(input.quantity), session = await mongoose.startSession(); let result;
  try { await session.withTransaction(async () => {
    if (options.authorizeTransaction) await options.authorizeTransaction(session);
    const replay = options.findReplay && await options.findReplay(session); if (replay) { result = replay; return; }
    await validateIdentity({ ...input, session });
    const identity = options.strictIdentity ? { $expr: { $and: [{ $eq: [{ $type: '$item' }, 'objectId'] }, { $eq: [{ $type: '$warehouse' }, 'objectId'] }, { $eq: [{ $type: '$itemType' }, 'string'] }] } } : {};
    const before = await InventoryBalance.findOneAndUpdate({ itemType: input.itemType, item: input.item, warehouse: input.warehouse, ...identity }, options.strictIdentity ? { $inc: { quantity } } : { $inc: { quantity }, $setOnInsert: { itemType: input.itemType, item: input.item, warehouse: input.warehouse } }, { upsert: !options.strictIdentity, new: false, session });
    if (options.strictIdentity && !before) {
      if (!options.allowInitialBalance) throw Object.assign(new Error('Inventory item not available'), { statusCode: 404 });
      // The caller must have locked an explicit active assignment and checked
      // the unique balance index before entering this transaction.
      await InventoryBalance.create([{ itemType: input.itemType, item: input.item, warehouse: input.warehouse, quantity }], { session });
    }
    const beforeQuantity = before?.quantity || 0, afterQuantity = beforeQuantity + quantity;
    const [transaction] = await InventoryTransaction.create([ledger({ ...input, quantity, movementType: 'StockIn', beforeQuantity, afterQuantity, userId })], { session });
    result = { balance: await InventoryBalance.findOne({ itemType: input.itemType, item: input.item, warehouse: input.warehouse, ...identity }).session(session), transaction };
    if (options.recordResult) await options.recordResult(session, result);
  }); return result; } finally { await session.endSession(); }
};
const stockOut = async (input, userId, options = {}) => {
  if (!positive(input.quantity)) throw Object.assign(new Error("Quantity must be greater than zero"), { statusCode: 400 });
  const quantity = Number(input.quantity), session = await mongoose.startSession(); let result;
  try { await session.withTransaction(async () => {
    if (options.authorizeTransaction) await options.authorizeTransaction(session);
    const replay = options.findReplay && await options.findReplay(session); if (replay) { result = replay; return; }
    await validateIdentity({ ...input, session });
    const identity = options.strictIdentity ? { $expr: { $and: [{ $eq: [{ $type: '$item' }, 'objectId'] }, { $eq: [{ $type: '$warehouse' }, 'objectId'] }, { $eq: [{ $type: '$itemType' }, 'string'] }] } } : {};
    const before = await InventoryBalance.findOneAndUpdate({ itemType: input.itemType, item: input.item, warehouse: input.warehouse, quantity: { $gte: quantity }, ...identity }, { $inc: { quantity: -quantity } }, { new: false, session });
    if (!before) throw Object.assign(new Error(options.strictIdentity ? 'Insufficient stock or item unavailable' : 'Insufficient stock'), { statusCode: 409 });
    const [transaction] = await InventoryTransaction.create([ledger({ ...input, quantity, movementType: 'StockOut', beforeQuantity: before.quantity, afterQuantity: before.quantity - quantity, userId })], { session });
    result = { balance: await InventoryBalance.findById(before._id).session(session), transaction };
    if (options.recordResult) await options.recordResult(session, result);
  }); return result; } finally { await session.endSession(); }
};
const transfer = async (input, userId, options = {}) => {
  if (!positive(input.quantity) || input.sourceWarehouse === input.destinationWarehouse) throw Object.assign(new Error("Positive quantity and different warehouses are required"), { statusCode: 400 });
  const quantity = Number(input.quantity), batchId = `TRF-${Date.now()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`, session = await mongoose.startSession(); let result;
  try { await session.withTransaction(async () => {
    if (options.authorizeTransaction) await options.authorizeTransaction(session);
    const replay = options.findReplay && await options.findReplay(session); if (replay) { result = replay; return; }
    await validateIdentity({ itemType: input.itemType, item: input.item, warehouse: input.sourceWarehouse, session });
    if (!mongoose.isObjectIdOrHexString(input.destinationWarehouse) || !(await Warehouse.exists({ _id: input.destinationWarehouse }).session(session))) throw Object.assign(new Error("Destination warehouse not found"), { statusCode: 404 });
    const scalarIdentity = { $and: [{ $eq: [{ $type: '$item' }, 'objectId'] }, { $eq: [{ $type: '$warehouse' }, 'objectId'] }, { $eq: [{ $type: '$itemType' }, 'string'] }] };
    const sourceBefore = await InventoryBalance.findOneAndUpdate({ itemType: input.itemType, item: input.item, warehouse: input.sourceWarehouse, quantity: { $gte: quantity }, ...(options.strictIdentity ? { $expr: scalarIdentity } : {}) }, { $inc: { quantity: -quantity } }, { new: false, session });
    if (!sourceBefore) throw Object.assign(new Error("Insufficient stock"), { statusCode: 409 });
    let destinationBefore;
    if (options.strictIdentity) {
      destinationBefore = await InventoryBalance.findOneAndUpdate({ itemType: input.itemType, item: input.item, warehouse: input.destinationWarehouse, $expr: scalarIdentity }, { $inc: { quantity } }, { new: false, session });
      if (!destinationBefore) await InventoryBalance.create([{ itemType: input.itemType, item: input.item, warehouse: input.destinationWarehouse, quantity }], { session });
    } else destinationBefore = await InventoryBalance.findOneAndUpdate({ itemType: input.itemType, item: input.item, warehouse: input.destinationWarehouse }, { $inc: { quantity }, $setOnInsert: { itemType: input.itemType, item: input.item, warehouse: input.destinationWarehouse } }, { upsert: true, new: false, session });
    const destinationQuantity = destinationBefore?.quantity || 0;
    const entries = await InventoryTransaction.create([ledger({ ...input, warehouse: input.sourceWarehouse, quantity, movementType: "TransferOut", beforeQuantity: sourceBefore.quantity, afterQuantity: sourceBefore.quantity - quantity, batchId, userId }), ledger({ ...input, warehouse: input.destinationWarehouse, quantity, movementType: "TransferIn", beforeQuantity: destinationQuantity, afterQuantity: destinationQuantity + quantity, batchId, userId })], { session, ordered: true });
    result = { batchId, transactions: entries };
    if (options.recordResult) await options.recordResult(session, result);
  }); return result; } finally { await session.endSession(); }
};
const audit = async (input, userId, options = {}) => {
  if (!nonnegative(input.physicalQuantity)) throw Object.assign(new Error("Physical quantity must be zero or greater"), { statusCode: 400 });
  const physicalQuantity = Number(input.physicalQuantity), session = await mongoose.startSession(); let result;
  try { await session.withTransaction(async () => {
    if (options.authorizeTransaction) await options.authorizeTransaction(session);
    const replay = options.findReplay && await options.findReplay(session); if (replay) { result = replay; return; }
    await validateIdentity({ ...input, session });
    const identity = options.strictIdentity ? { $expr: { $and: [{ $eq: [{ $type: '$item' }, 'objectId'] }, { $eq: [{ $type: '$warehouse' }, 'objectId'] }, { $eq: [{ $type: '$itemType' }, 'string'] }] } } : {};
    let balance = await InventoryBalance.findOne({ itemType: input.itemType, item: input.item, warehouse: input.warehouse, ...identity }).session(session);
    if (!balance && options.strictIdentity) throw Object.assign(new Error('Inventory item not available'), { statusCode: 404 });
    if (!balance) [balance] = await InventoryBalance.create([{ itemType: input.itemType, item: input.item, warehouse: input.warehouse, quantity: 0 }], { session });
    const systemQuantity = balance.quantity, difference = physicalQuantity - systemQuantity; balance.quantity = physicalQuantity; await balance.save({ session });
    const [auditRecord] = await InventoryAudit.create([{ itemType: input.itemType, item: input.item, warehouse: input.warehouse, systemQuantity, physicalQuantity, difference, reason: String(input.reason || '').trim().slice(0, 250), notes: String(input.notes || '').trim().slice(0, 1000), auditedBy: userId }], { session });
    let transaction = null; if (difference !== 0) [transaction] = await InventoryTransaction.create([ledger({ ...input, quantity: Math.abs(difference), movementType: difference > 0 ? 'AdjustmentIncrease' : 'AdjustmentDecrease', beforeQuantity: systemQuantity, afterQuantity: physicalQuantity, batchId: `AUD-${auditRecord._id}`, userId })], { session });
    result = { audit: auditRecord, balance, transaction }; if (options.recordResult) await options.recordResult(session, result);
  }); return result; } finally { await session.endSession(); }
};
module.exports = { models, validateIdentity, ledger, stockIn, stockOut, transfer, audit };
