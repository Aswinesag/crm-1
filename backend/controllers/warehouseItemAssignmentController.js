const Assignment = require('../models/WarehouseItemAssignment');
const { models } = require('../services/canonicalInventoryService');
const service = require('../services/warehouseItemAssignmentService');

const fields = '_id warehouse itemType item status createdBy updatedBy deactivatedBy deactivatedAt reason createdAt updatedAt';
const fail = (res, error) => res.status(error.code === 11000 ? 409 : error.statusCode || 503).json({ success: false, message: error.statusCode ? error.message : error.code === 11000 ? 'Assignment already exists' : 'Assignment service unavailable' });
const allowedQuery = (query, fields) => Object.entries(query).every(([key, value]) => fields.includes(key) && typeof value === 'string');
const scalar = (field, type) => ({ $eq: [{ $type: `$${field}` }, type] });
const list = async (req, res) => {
  const q = req.query;
  if (!service.validId(req.params.id) || !allowedQuery(q, ['itemType', 'status', 'page', 'limit']) || (q.itemType !== undefined && !service.validType(q.itemType)) || (q.status !== undefined && !['Active', 'Inactive'].includes(q.status)) || ['page', 'limit'].some((key) => q[key] !== undefined && !/^[1-9]\d{0,5}$/.test(q[key]))) return res.status(400).json({ success: false, message: 'Invalid assignment filter' });
  try {
    const page = Number(q.page || 1), limit = Math.min(100, Number(q.limit || 25));
    const str = (field) => ({ $convert: { input: `$${field}`, to: 'string', onError: '', onNull: '' } });
    const filter = { warehouse: req.params.id, itemType: q.itemType || { $in: Object.keys(models) }, ...(q.status ? { status: q.status } : {}), $expr: { $and: [scalar('warehouse', 'objectId'), scalar('item', 'objectId'), scalar('itemType', 'string'), scalar('status', 'string'), { $eq: ['$_id', { $concat: [str('warehouse'), ':', str('itemType'), ':', str('item')] }] }] } };
    const [rows, totalRecords] = await Promise.all([Assignment.find(filter).select(fields).sort({ _id: 1 }).skip((page - 1) * limit).limit(limit).lean(), Assignment.countDocuments(filter)]);
    const resolved = await Promise.all(Object.entries(models).map(async ([type, model]) => {
      const ids = rows.filter((row) => row.itemType === type).map((row) => row.item);
      const items = ids.length ? await model.find({ _id: { $in: ids } }).select('_id productCode productName materialCode materialName componentCode componentName status').lean() : [];
      return items.map((item) => [`${type}:${String(item._id)}`, item]);
    }));
    const byId = new Map(resolved.flat());
    const data = rows.map((row) => ({ ...row, itemInfo: byId.get(`${row.itemType}:${String(row.item)}`) || null }));
    return res.json({ success: true, data, totalRecords, currentPage: page, totalPages: Math.max(1, Math.ceil(totalRecords / limit)) });
  } catch (error) { return fail(res, error); }
};
const get = async (req, res) => {
  if (!service.validId(req.params.id) || !service.validType(req.params.itemType) || !service.validId(req.params.itemId) || Object.keys(req.query).length) return res.status(400).json({ success: false, message: 'Invalid assignment request' });
  try { const data = await Assignment.findOne(service.identity(req.params.id, req.params.itemType, req.params.itemId)).select(fields).lean(); return data ? res.json({ success: true, data }) : res.status(404).json({ success: false, message: 'Assignment not found' }); }
  catch (error) { return fail(res, error); }
};
const mutate = (action) => async (req, res) => {
  if (Object.keys(req.query).length) return res.status(400).json({ success: false, message: 'Invalid assignment request' });
  let input = req.body;
  if (action !== 'create') {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((key) => key !== 'reason')) return res.status(400).json({ success: false, message: 'Invalid assignment request' });
    input = { ...input, itemType: req.params.itemType, item: req.params.itemId };
  }
  try { const data = await service.change(action, req.params.id, input, req.user, req.auth?.sessionVersion); return res.status(action === 'create' ? 201 : 200).json({ success: true, data }); }
  catch (error) { return fail(res, error); }
};
module.exports = { list, get, create: mutate('create'), deactivate: mutate('deactivate'), reactivate: mutate('reactivate') };
