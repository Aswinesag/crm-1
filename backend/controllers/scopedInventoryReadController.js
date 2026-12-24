const mongoose = require('mongoose');
const Membership = require('../models/WarehouseMembership');
const Warehouse = require('../models/Warehouse');
const InventoryBalance = require('../models/InventoryBalance');
const InventoryTransaction = require('../models/InventoryTransaction');
const InventoryAudit = require('../models/InventoryAudit');
const Assignment = require('../models/WarehouseItemAssignment');
const { models } = require('../services/canonicalInventoryService');

const scalar = (field, type) => ({ $eq: [{ $type: `$${field}` }, type] });
const validId = (value) => typeof value === 'string' && mongoose.isObjectIdOrHexString(value);
const oid = (value) => new mongoose.Types.ObjectId(value);
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const text = (value) => String(value || '').trim().slice(0, 120);
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const parseDay = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw fail(400, 'Invalid date filter');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw fail(400, 'Invalid date filter');
  return date;
};
const queryValues = (query, extra) => {
  const allowed = new Set(['page', 'limit', 'warehouse', 'itemType', 'search', ...extra]);
  if (Object.keys(query).some((key) => !allowed.has(key) || typeof query[key] !== 'string')) throw fail(400, 'Invalid inventory filter');
  if (query.warehouse && !validId(query.warehouse)) throw fail(400, 'Invalid inventory filter');
  if (query.itemType && !Object.hasOwn(models, query.itemType)) throw fail(400, 'Invalid inventory filter');
  for (const field of ['page', 'limit']) if (query[field] && !/^[1-9]\d{0,5}$/.test(query[field])) throw fail(400, 'Invalid inventory filter');
  return { page: Number(query.page || 1), limit: Math.min(100, Number(query.limit || 25)) };
};
const warehouseScope = async (actor, requested) => {
  const memberships = await Membership.find({ user: actor._id, $expr: { $and: [scalar('user', 'objectId'), scalar('warehouse', 'objectId')] } }).select('_id warehouse').lean();
  const ids = memberships.filter((row) => row._id === `${String(actor._id).toLowerCase()}:${String(row.warehouse).toLowerCase()}`).map((row) => row.warehouse);
  const warehouses = await Warehouse.find({ _id: { $in: ids } }).select('_id warehouseCode warehouseName location').lean();
  return requested ? warehouses.filter((row) => String(row._id) === requested.toLowerCase()) : warehouses;
};
const itemLookup = () => [
  ...Object.entries(models).map(([type, Model]) => ({ $lookup: { from: Model.collection.name, localField: 'item', foreignField: '_id', pipeline: [{ $project: { productCode: 1, productName: 1, materialCode: 1, materialName: 1, componentCode: 1, componentName: 1, reorderLevel: 1, status: 1 } }], as: `item_${type}` } })),
  { $set: { itemDoc: { $switch: { branches: Object.keys(models).map((type) => ({ case: { $eq: ['$itemType', type] }, then: { $arrayElemAt: [`$item_${type}`, 0] } })), default: null } } } },
  { $match: { itemDoc: { $ne: null } } },
];
const safeItem = { _id: '$itemDoc._id', productCode: '$itemDoc.productCode', productName: '$itemDoc.productName', materialCode: '$itemDoc.materialCode', materialName: '$itemDoc.materialName', componentCode: '$itemDoc.componentCode', componentName: '$itemDoc.componentName', reorderLevel: '$itemDoc.reorderLevel' };
const searchMatch = (value) => value ? [{ $match: { $or: ['productCode', 'productName', 'materialCode', 'materialName', 'componentCode', 'componentName'].map((field) => ({ [`itemDoc.${field}`]: { $regex: escape(text(value)), $options: 'i' } })) } }] : [];
const respondError = (res, error) => res.status(error.statusCode || 503).json({ success: false, message: error.statusCode ? error.message : 'Inventory records unavailable' });

const balanceMatch = (warehouses) => ({ warehouse: { $in: warehouses.map((row) => row._id) }, $expr: { $and: [scalar('warehouse', 'objectId'), scalar('item', 'objectId'), scalar('itemType', 'string'), { $isNumber: '$quantity' }] } });
const warehouseLookup = () => [{ $lookup: { from: Warehouse.collection.name, localField: 'warehouse', foreignField: '_id', pipeline: [{ $project: { warehouseCode: 1, warehouseName: 1, location: 1 } }], as: 'warehouseDoc' } }, { $unwind: '$warehouseDoc' }];
// Start with explicit assignments, not historical balances. Limit the lookup to
// two rows so an ambiguous balance is never interpreted as a single quantity.
const assignedStock = (warehouses, itemType, item) => {
  const str = (field) => ({ $convert: { input: `$${field}`, to: 'string', onError: '', onNull: '' } });
  const match = { warehouse: { $in: warehouses.map((row) => row._id) }, status: 'Active', itemType: itemType || { $in: Object.keys(models) }, $expr: { $and: [scalar('warehouse', 'objectId'), scalar('item', 'objectId'), scalar('itemType', 'string'), scalar('status', 'string'), { $eq: ['$_id', { $concat: [str('warehouse'), ':', str('itemType'), ':', str('item')] }] }] } };
  if (item) match.item = item;
  return [
    { $match: match },
    { $lookup: { from: Warehouse.collection.name, localField: 'warehouse', foreignField: '_id', pipeline: [{ $match: { status: 'Active' } }, { $project: { warehouseCode: 1, warehouseName: 1, location: 1 } }], as: 'warehouseDoc' } },
    { $unwind: '$warehouseDoc' },
    { $lookup: { from: InventoryBalance.collection.name, let: { warehouseId: '$warehouse', itemId: '$item', kind: '$itemType' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$warehouse', '$$warehouseId'] }, { $eq: ['$item', '$$itemId'] }, { $eq: ['$itemType', '$$kind'] }, scalar('warehouse', 'objectId'), scalar('item', 'objectId'), scalar('itemType', 'string')] } } }, { $limit: 2 }, { $project: { quantity: 1, createdAt: 1, updatedAt: 1 } }], as: 'balances' } },
    { $match: { $expr: { $or: [{ $eq: [{ $size: '$balances' }, 0] }, { $and: [{ $eq: [{ $size: '$balances' }, 1] }, { $isNumber: { $arrayElemAt: ['$balances.quantity', 0] } }] }] } } },
    { $set: { quantity: { $ifNull: [{ $arrayElemAt: ['$balances.quantity', 0] }, 0] }, updatedAt: { $ifNull: [{ $arrayElemAt: ['$balances.updatedAt', 0] }, '$updatedAt'] } } },
    ...itemLookup(), { $match: { 'itemDoc.status': 'Active' } },
  ];
};
// Inventory-only item choices: an assignment is not a Product Master grant.
// Scope is resolved before the aggregate, and missing or foreign warehouses
// are indistinguishable. No user, supplier or commercial fields are returned.
const assignmentChoices = async (req, res) => {
  try {
    if (Object.keys(req.query).some((key) => !['warehouse', 'itemType', 'page', 'limit'].includes(key))) throw fail(400, 'Invalid inventory filter');
    const { page, limit } = queryValues(req.query, []);
    if (!validId(req.query.warehouse) || !Object.hasOwn(models, req.query.itemType || '')) throw fail(400, 'Invalid inventory filter');
    const warehouses = await warehouseScope(req.user, req.query.warehouse);
    if (!warehouses.length || !await Warehouse.exists({ _id: warehouses[0]._id, status: 'Active' })) return res.status(404).json({ success: false, message: 'Warehouse not available' });
    const str = (field) => ({ $convert: { input: `$${field}`, to: 'string', onError: '', onNull: '' } });
    const match = { warehouse: warehouses[0]._id, itemType: req.query.itemType, status: 'Active', $expr: { $and: [scalar('warehouse', 'objectId'), scalar('item', 'objectId'), scalar('itemType', 'string'), scalar('status', 'string'), { $eq: ['$_id', { $concat: [str('warehouse'), ':', str('itemType'), ':', str('item')] }] }] } };
    const [result] = await Assignment.aggregate([{ $match: match }, ...itemLookup(), { $match: { 'itemDoc.status': 'Active' } }, { $project: { _id: 0, itemType: 1, item: safeItem } }, { $sort: { 'item._id': 1 } }, { $facet: { data: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'count' }] } }]);
    const totalRecords = result?.total?.[0]?.count || 0;
    return res.json({ success: true, data: result?.data || [], totalRecords, currentPage: page, totalPages: Math.max(1, Math.ceil(totalRecords / limit)) });
  } catch (error) { return respondError(res, error); }
};
const overview = async (req, res) => {
  try {
    const { page, limit } = queryValues(req.query, ['stockStatus']);
    if (req.query.stockStatus && !['In Stock', 'Low Stock', 'Out of Stock'].includes(req.query.stockStatus)) throw fail(400, 'Invalid inventory filter');
    const warehouses = await warehouseScope(req.user, req.query.warehouse);
    const search = text(req.query.search);
    const pipeline = [...assignedStock(warehouses, req.query.itemType),
      ...(search ? [{ $match: { $or: [...['productCode', 'productName', 'materialCode', 'materialName', 'componentCode', 'componentName'].map((field) => ({ [`itemDoc.${field}`]: { $regex: escape(search), $options: 'i' } })), { 'warehouseDoc.warehouseName': { $regex: escape(search), $options: 'i' } }] } }] : []),
      { $set: { reorderLevel: { $ifNull: ['$itemDoc.reorderLevel', 0] }, stockStatus: { $cond: [{ $lte: ['$quantity', 0] }, 'Out of Stock', { $cond: [{ $lte: ['$quantity', { $ifNull: ['$itemDoc.reorderLevel', 0] }] }, 'Low Stock', 'In Stock'] }] } } },
      ...(req.query.stockStatus ? [{ $match: { stockStatus: req.query.stockStatus } }] : []),
      { $project: { itemType: 1, item: safeItem, warehouse: '$warehouseDoc', quantity: 1, reorderLevel: 1, stockStatus: 1, createdAt: 1, updatedAt: 1 } },
      { $sort: { updatedAt: -1, _id: -1 } }, { $facet: { data: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'count' }] } }];
    const [result] = await Assignment.aggregate(pipeline); const totalRecords = result?.total?.[0]?.count || 0;
    return res.json({ success: true, data: result?.data || [], totalRecords, currentPage: page, totalPages: Math.max(1, Math.ceil(totalRecords / limit)) });
  } catch (error) { return respondError(res, error); }
};

const transactions = async (req, res) => {
  try {
    const { page, limit } = queryValues(req.query, ['movementType', 'item', 'fromDate', 'toDate', 'sort']);
    const { movementType, item, fromDate, toDate, sort } = req.query;
    const movements = ['StockIn', 'StockOut', 'TransferOut', 'TransferIn', 'AdjustmentIncrease', 'AdjustmentDecrease'];
    if ((movementType && !movements.includes(movementType)) || (item && !validId(item)) || (sort && !['newest', 'oldest'].includes(sort))) throw fail(400, 'Invalid inventory filter');
    const from = fromDate ? parseDay(fromDate) : null, to = toDate ? parseDay(toDate) : null;
    if (from && to && from > to) throw fail(400, 'Invalid date range');
    const warehouses = await warehouseScope(req.user, req.query.warehouse);
    const filter = { warehouse: { $in: warehouses.map((row) => row._id) }, $expr: { $and: [scalar('warehouse', 'objectId'), scalar('item', 'objectId'), scalar('itemType', 'string')] } };
    if (req.params.id) { if (!validId(req.params.id) || Object.keys(req.query).length) throw fail(400, 'Invalid transaction request'); filter._id = oid(req.params.id); }
    if (req.query.itemType) filter.itemType = req.query.itemType;
    if (movementType) filter.movementType = movementType;
    if (item) filter.item = oid(item);
    if (from || to) filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lt: new Date(to.getTime() + 86400000) } : {}) };
    const pipeline = [{ $match: filter }, ...itemLookup(), ...searchMatch(req.query.search),
      { $lookup: { from: Warehouse.collection.name, localField: 'warehouse', foreignField: '_id', pipeline: [{ $project: { warehouseCode: 1, warehouseName: 1, location: 1 } }], as: 'warehouseDoc' } },
      { $unwind: '$warehouseDoc' },
      { $project: { itemType: 1, item: safeItem, warehouse: '$warehouseDoc', quantity: 1, movementType: 1, beforeQuantity: 1, afterQuantity: 1, reason: 1, notes: 1, createdAt: 1 } },
      { $sort: { createdAt: sort === 'oldest' ? 1 : -1, _id: sort === 'oldest' ? 1 : -1 } },
      { $facet: { data: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'count' }] } }];
    const [result] = await InventoryTransaction.aggregate(pipeline); const totalRecords = result?.total?.[0]?.count || 0;
    if (req.params.id) return result?.data?.length ? res.json({ success: true, data: result.data[0] }) : res.status(404).json({ success: false, message: 'Transaction not found' });
    return res.json({ success: true, data: result?.data || [], totalRecords, currentPage: page, totalPages: Math.max(1, Math.ceil(totalRecords / limit)) });
  } catch (error) { return respondError(res, error); }
};

const reorder = async (req, res) => {
  try {
    const { page, limit } = queryValues(req.query, ['stockStatus']);
    if (req.query.stockStatus && !['Low Stock', 'Out of Stock'].includes(req.query.stockStatus)) throw fail(400, 'Invalid inventory filter');
    const warehouses = await warehouseScope(req.user, req.query.warehouse);
    const pipeline = [...assignedStock(warehouses, req.query.itemType), { $group: { _id: { itemType: '$itemType', item: '$item' }, quantity: { $sum: '$quantity' } } },
      { $set: { itemType: '$_id.itemType', item: '$_id.item' } }, ...itemLookup(),
      { $match: { 'itemDoc.status': 'Active', $expr: { $lte: ['$quantity', { $ifNull: ['$itemDoc.reorderLevel', 0] }] } } }, ...searchMatch(req.query.search),
      { $set: { reorderLevel: { $ifNull: ['$itemDoc.reorderLevel', 0] }, stockStatus: { $cond: [{ $lte: ['$quantity', 0] }, 'Out of Stock', 'Low Stock'] } } },
      ...(req.query.stockStatus ? [{ $match: { stockStatus: req.query.stockStatus } }] : []),
      { $project: { _id: 0, itemType: 1, item: safeItem, quantity: 1, reorderLevel: 1, stockStatus: 1, suggestedQuantity: { $max: [0, { $subtract: ['$reorderLevel', '$quantity'] }] } } },
      { $sort: { itemType: 1, 'item._id': 1 } }, { $facet: { data: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'count' }] } }];
    const [result] = await Assignment.aggregate(pipeline); const totalRecords = result?.total?.[0]?.count || 0;
    const warehouse = req.query.warehouse ? warehouses[0] || null : null;
    return res.json({ success: true, data: (result?.data || []).map((row) => ({ ...row, warehouse })), totalRecords, currentPage: page, totalPages: Math.max(1, Math.ceil(totalRecords / limit)) });
  } catch (error) { return respondError(res, error); }
};
const audits = async (req, res) => {
  try {
    const { page, limit } = queryValues(req.query, []); const warehouses = await warehouseScope(req.user, req.query.warehouse);
    const filter = { warehouse: { $in: warehouses.map((row) => row._id) }, $expr: { $and: [scalar('warehouse', 'objectId'), scalar('item', 'objectId'), scalar('itemType', 'string')] } };
    if (req.query.itemType) filter.itemType = req.query.itemType;
    const [result] = await InventoryAudit.aggregate([{ $match: filter }, ...itemLookup(), ...searchMatch(req.query.search), { $lookup: { from: Warehouse.collection.name, localField: 'warehouse', foreignField: '_id', pipeline: [{ $project: { warehouseCode: 1, warehouseName: 1, location: 1 } }], as: 'warehouseDoc' } }, { $unwind: '$warehouseDoc' }, { $project: { itemType: 1, item: safeItem, warehouse: '$warehouseDoc', systemQuantity: 1, physicalQuantity: 1, difference: 1, reason: 1, notes: 1, createdAt: 1 } }, { $sort: { createdAt: -1, _id: -1 } }, { $facet: { data: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'count' }] } }]);
    const totalRecords = result?.total?.[0]?.count || 0;
    return res.json({ success: true, data: result?.data || [], totalRecords, currentPage: page, totalPages: Math.max(1, Math.ceil(totalRecords / limit)) });
  } catch (error) { return respondError(res, error); }
};

// These are inventory balance views, not product-master or warehouse records.
// Scope the balance first and expose only the fields used by Inventory.
const details = async (req, res) => {
  try {
    if (Object.keys(req.query).some((key) => !['page', 'limit'].includes(key))) throw fail(400, 'Invalid inventory request');
    const { page, limit } = queryValues(req.query, []);
    const byWarehouse = req.params.warehouseId !== undefined;
    if (byWarehouse ? !validId(req.params.warehouseId) : (!Object.hasOwn(models, req.params.itemType) || !validId(req.params.itemId))) throw fail(400, 'Invalid inventory request');
    const warehouses = await warehouseScope(req.user, byWarehouse ? req.params.warehouseId : undefined);
    if (byWarehouse && !warehouses.length) return res.status(404).json({ success: false, message: 'Inventory not found' });
    const [result] = await Assignment.aggregate([...assignedStock(warehouses, byWarehouse ? undefined : req.params.itemType, byWarehouse ? undefined : oid(req.params.itemId)), { $project: { itemType: 1, item: safeItem, warehouse: '$warehouseDoc', quantity: 1, createdAt: 1, updatedAt: 1 } }, { $sort: { _id: 1 } }, { $facet: { data: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'count' }] } }]);
    const totalRecords = result?.total?.[0]?.count || 0;
    if (!byWarehouse && !totalRecords) return res.status(404).json({ success: false, message: 'Inventory not found' });
    return res.json({ success: true, data: result?.data || [], totalRecords, currentPage: page, totalPages: Math.max(1, Math.ceil(totalRecords / limit)) });
  } catch (error) { return respondError(res, error); }
};

const warehouseSummary = async (req, res) => {
  try {
    if (Object.keys(req.query).length) throw fail(400, 'Invalid inventory filter');
    const warehouses = await warehouseScope(req.user);
    const data = await Assignment.aggregate([
      ...assignedStock(warehouses),
      { $group: { _id: '$warehouse', distinctItems: { $addToSet: { itemType: '$itemType', item: '$item' } }, totalQuantity: { $sum: '$quantity' } } },
      { $lookup: { from: Warehouse.collection.name, localField: '_id', foreignField: '_id', pipeline: [{ $project: { warehouseCode: 1, warehouseName: 1 } }], as: 'warehouse' } },
      { $unwind: '$warehouse' },
      { $project: { _id: 0, warehouseId: '$_id', warehouseName: '$warehouse.warehouseName', warehouseCode: '$warehouse.warehouseCode', itemCount: { $size: '$distinctItems' }, totalQuantity: 1 } },
      { $sort: { warehouseId: 1 } },
    ]);
    return res.json({ success: true, data });
  } catch (error) { return respondError(res, error); }
};

const monthlyReport = async (req, res) => {
  try {
    if (Object.keys(req.query).length) throw fail(400, 'Invalid inventory filter');
    const warehouses = await warehouseScope(req.user);
    const start = new Date(); start.setMonth(start.getMonth() - 5, 1); start.setHours(0, 0, 0, 0);
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const rows = await InventoryTransaction.aggregate([
      { $match: { warehouse: { $in: warehouses.map((row) => row._id) }, createdAt: { $gte: start }, $expr: { $and: [scalar('warehouse', 'objectId'), scalar('item', 'objectId'), scalar('itemType', 'string'), { $isNumber: '$quantity' }] } } },
      { $match: { itemType: { $in: Object.keys(models) } } },
      ...itemLookup(),
      { $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m', timezone } }, stockIn: { $sum: { $cond: [{ $in: ['$movementType', ['StockIn', 'TransferIn', 'AdjustmentIncrease']] }, '$quantity', 0] } }, stockOut: { $sum: { $cond: [{ $in: ['$movementType', ['StockIn', 'TransferIn', 'AdjustmentIncrease']] }, 0, '$quantity'] } } } },
      { $sort: { _id: 1 } },
    ]);
    return res.json({ success: true, data: rows.map((row) => ({ month: new Date(`${row._id}-01T00:00:00.000Z`).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }), stockIn: row.stockIn, stockOut: row.stockOut })) });
  } catch (error) { return respondError(res, error); }
};
const topMaterials = async (req, res) => {
  try {
    if (Object.keys(req.query).length) throw fail(400, 'Invalid inventory filter');
    const warehouses = await warehouseScope(req.user);
    const data = await InventoryTransaction.aggregate([
      { $match: { warehouse: { $in: warehouses.map((row) => row._id) }, $expr: { $and: [scalar('warehouse', 'objectId'), scalar('item', 'objectId'), scalar('itemType', 'string'), { $isNumber: '$quantity' }] } } },
      { $match: { itemType: { $in: Object.keys(models) } } },
      { $sort: { createdAt: -1, _id: -1 } }, { $limit: 1000 }, ...itemLookup(),
      { $group: { _id: { type: '$itemType', item: '$item' }, itemName: { $first: { $ifNull: ['$itemDoc.productName', { $ifNull: ['$itemDoc.materialName', { $ifNull: ['$itemDoc.componentName', 'Unknown item'] }] }] } }, movementCount: { $sum: 1 }, totalMoved: { $sum: '$quantity' } } },
      { $sort: { totalMoved: -1, '_id.type': 1, '_id.item': 1 } }, { $limit: 10 },
      { $project: { _id: 0, itemType: '$_id.type', itemName: 1, movementCount: 1, totalMoved: 1 } },
    ]);
    return res.json({ success: true, data });
  } catch (error) { return respondError(res, error); }
};
const groupedStock = (warehouses) => [
  ...assignedStock(warehouses),
  { $group: { _id: { itemType: '$itemType', item: '$item' }, quantity: { $sum: '$quantity' } } },
  { $set: { itemType: '$_id.itemType', item: '$_id.item' } }, ...itemLookup(),
  { $match: { 'itemDoc.status': 'Active' } },
  { $set: { reorderLevel: { $ifNull: ['$itemDoc.reorderLevel', 0] } } },
];
const stockMetrics = async (warehouses) => {
  const [row] = await Assignment.aggregate([...groupedStock(warehouses), { $group: { _id: null, totalItems: { $sum: 1 }, totalQuantity: { $sum: '$quantity' }, outOfStock: { $sum: { $cond: [{ $lte: ['$quantity', 0] }, 1, 0] } }, lowStock: { $sum: { $cond: [{ $and: [{ $gt: ['$quantity', 0] }, { $lte: ['$quantity', '$reorderLevel'] }] }, 1, 0] } } } }]);
  const totals = row || { totalItems: 0, totalQuantity: 0, outOfStock: 0, lowStock: 0 };
  return { ...totals, inStock: totals.totalItems - totals.outOfStock - totals.lowStock };
};
const stockOverview = async (req, res) => {
  try { if (Object.keys(req.query).length) throw fail(400, 'Invalid inventory filter'); const metrics = await stockMetrics(await warehouseScope(req.user)); const { totalItems, inStock, lowStock, outOfStock, totalQuantity } = metrics; return res.json({ success: true, data: { totalItems, inStock, lowStock, outOfStock, totalQuantity } }); }
  catch (error) { return respondError(res, error); }
};
const dashboardSummary = async (req, res) => {
  try {
    if (Object.keys(req.query).length) throw fail(400, 'Invalid inventory filter');
    const warehouses = await warehouseScope(req.user); const ids = warehouses.map((row) => row._id);
    const [metrics, activeWarehouses, txn] = await Promise.all([stockMetrics(warehouses), Warehouse.countDocuments({ _id: { $in: ids }, status: 'Active' }), InventoryTransaction.aggregate([{ $match: { warehouse: { $in: ids }, $expr: { $and: [scalar('warehouse', 'objectId'), scalar('item', 'objectId'), scalar('itemType', 'string')] } } }, ...itemLookup(), { $count: 'count' }])]);
    return res.json({ success: true, data: { totalItems: metrics.totalItems, totalStockQuantity: metrics.totalQuantity, lowStockCount: metrics.lowStock, outOfStockCount: metrics.outOfStock, activeWarehouses, transactionCount: txn[0]?.count || 0 } });
  } catch (error) { return respondError(res, error); }
};
const lowStockList = async (req, res) => {
  try {
    if (Object.keys(req.query).some((key) => !['page', 'limit'].includes(key))) throw fail(400, 'Invalid inventory filter');
    const { page, limit } = queryValues(req.query, []); const warehouses = await warehouseScope(req.user);
    const [result] = await Assignment.aggregate([...groupedStock(warehouses), { $match: { $expr: { $and: [{ $gt: ['$quantity', 0] }, { $lte: ['$quantity', '$reorderLevel'] }] } } }, { $project: { _id: '$itemDoc._id', itemType: 1, itemName: { $ifNull: ['$itemDoc.productName', { $ifNull: ['$itemDoc.materialName', '$itemDoc.componentName'] }] }, currentStock: '$quantity', reorderLevel: 1 } }, { $sort: { itemType: 1, _id: 1 } }, { $facet: { data: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'count' }] } }]);
    const totalRecords = result?.total?.[0]?.count || 0; return res.json({ success: true, data: result?.data || [], totalRecords, currentPage: page, totalPages: Math.max(1, Math.ceil(totalRecords / limit)) });
  } catch (error) { return respondError(res, error); }
};
const recentTransactions = async (req, res) => {
  try {
    if (Object.keys(req.query).length) throw fail(400, 'Invalid inventory filter');
    const warehouses = await warehouseScope(req.user);
    const data = await InventoryTransaction.aggregate([{ $match: { warehouse: { $in: warehouses.map((row) => row._id) }, $expr: { $and: [scalar('warehouse', 'objectId'), scalar('item', 'objectId'), scalar('itemType', 'string')] } } }, ...itemLookup(), ...warehouseLookup(), { $sort: { createdAt: -1, _id: -1 } }, { $limit: 20 }, { $project: { itemType: 1, item: safeItem, warehouse: '$warehouseDoc', quantity: 1, movementType: 1, createdAt: 1, itemName: { $ifNull: ['$itemDoc.productName', { $ifNull: ['$itemDoc.materialName', '$itemDoc.componentName'] }] } } }]);
    return res.json({ success: true, data });
  } catch (error) { return respondError(res, error); }
};
module.exports = { overview, transactions, reorder, audits, details, warehouseSummary, monthlyReport, topMaterials, stockOverview, dashboardSummary, lowStockList, recentTransactions, assignmentChoices };
