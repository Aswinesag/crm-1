// Bounded reference data for non-company actors. An action grant is required
// by the route; this scope is derived from warehouse membership and balances.
const mongoose = require('mongoose');
const Membership = require('../models/WarehouseMembership');
const Warehouse = require('../models/Warehouse');
const InventoryBalance = require('../models/InventoryBalance');
const Product = require('../models/Product');
const RawMaterial = require('../models/RawMaterial');
const Component = require('../models/Component');
const Category = require('../models/Category');
const SubCategory = require('../models/SubCategory');
const Brand = require('../models/Brand');
const Unit = require('../models/Unit');
const HsnCode = require('../models/HsnCode');

const productTypes = { '/products': ['Product', Product], '/raw-materials': ['RawMaterial', RawMaterial], '/components': ['Component', Component] };
const settings = { '/categories': ['category', Category, 'name status'], '/subcategories': ['subCategory', SubCategory, 'name category status'], '/brands': ['brand', Brand, 'name status'], '/units': ['unit', Unit, 'name shortName status'], '/hsn-codes': ['hsnCode', HsnCode, 'hsnCode gstPercentage'] };
const safeFields = 'productCode productName productType materialCode materialName componentCode componentName category unit status reorderLevel';
const scalar = (field) => ({ $eq: [{ $type: `$${field}` }, 'objectId'] });
const validQuery = (query, allowed) => Object.keys(query).every((key) => allowed.includes(key) && typeof query[key] === 'string');
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const paging = (query) => ({ page: Math.max(1, parseInt(query.page, 10) || 1), limit: Math.min(200, Math.max(1, parseInt(query.limit, 10) || 10)) });
const scope = async (actor) => {
  const rows = await Membership.find({ user: actor._id, $expr: { $and: [scalar('user'), scalar('warehouse')] } }).select('_id warehouse').lean();
  const warehouseIds = rows.filter((row) => row._id === `${String(actor._id).toLowerCase()}:${String(row.warehouse).toLowerCase()}`).map((row) => row.warehouse);
  const existing = await Warehouse.find({ _id: { $in: warehouseIds } }).select('_id').lean();
  return InventoryBalance.find({ warehouse: { $in: existing.map((row) => row._id) }, $expr: { $and: [scalar('warehouse'), scalar('item'), { $eq: [{ $type: '$itemType' }, 'string'] }] } }).select('itemType item').lean();
};
const idsOf = (balances, type) => balances.filter((row) => row.itemType === type && row.item instanceof mongoose.Types.ObjectId).map((row) => row.item);
const productList = (path) => async (req, res) => {
  if (!validQuery(req.query, ['page', 'limit', 'search', 'keyword', 'status', 'productType'])) return res.status(400).json({ success: false, message: 'Invalid product filter' });
  try {
    const [type, Model] = productTypes[path]; const balances = await scope(req.user); const { page, limit } = paging(req.query);
    const filter = { _id: { $in: idsOf(balances, type) }, $expr: { $and: [scalar('category'), scalar('unit')] } };
    const search = String(req.query.search || req.query.keyword || '').trim().slice(0, 120);
    if (search) filter.$or = ['productCode', 'productName', 'materialCode', 'materialName', 'componentCode', 'componentName'].map((field) => ({ [field]: { $regex: escape(search), $options: 'i' } }));
    if (['Active', 'Inactive'].includes(req.query.status)) filter.status = req.query.status;
    if (type === 'Product' && ['Raw Material', 'Finished Product', 'Service'].includes(req.query.productType)) filter.productType = req.query.productType;
    const [data, totalRecords] = await Promise.all([Model.find(filter).select(safeFields).populate('category', 'name status').populate('unit', 'name shortName status').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), Model.countDocuments(filter)]);
    return res.json({ success: true, data, totalRecords, currentPage: page, totalPages: Math.max(1, Math.ceil(totalRecords / limit)) });
  } catch (_) { return res.status(503).json({ success: false, message: 'Product references unavailable' }); }
};
const settingList = (path) => async (req, res) => {
  if (!validQuery(req.query, ['page', 'limit', 'search', 'keyword'])) return res.status(400).json({ success: false, message: 'Invalid settings filter' });
  try {
    const [field, Model, projection] = settings[path]; const balances = await scope(req.user);
    const products = await Promise.all(Object.values(productTypes).map(([type, source]) => source.find({ _id: { $in: idsOf(balances, type) }, $expr: { $and: [scalar('category'), scalar('unit'), scalar(field)] } }).select(field).lean()));
    const ids = products.flat().map((row) => row[field]).filter((id) => id instanceof mongoose.Types.ObjectId);
    const filter = { _id: { $in: ids } }; const { page, limit } = paging(req.query);
    const search = String(req.query.search || req.query.keyword || '').trim().slice(0, 120);
    if (search) filter[path === '/hsn-codes' ? 'hsnCode' : 'name'] = { $regex: escape(search), $options: 'i' };
    const [data, totalRecords] = await Promise.all([Model.find(filter).select(projection).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), Model.countDocuments(filter)]);
    return res.json({ success: true, data, totalRecords, currentPage: page, totalPages: Math.max(1, Math.ceil(totalRecords / limit)) });
  } catch (_) { return res.status(503).json({ success: false, message: 'Product references unavailable' }); }
};
module.exports = { productList, settingList };
