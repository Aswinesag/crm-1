const mongoose = require('mongoose');
const Warehouse = require('../models/Warehouse');
const Balance = require('../models/InventoryBalance');
const Assignment = require('../models/WarehouseItemAssignment');
const Transaction = require('../models/InventoryTransaction');
const { models } = require('../services/canonicalInventoryService');
const { relationshipFilter } = require('../services/warehouseItemAssignmentService');

const isId = (value) => value instanceof mongoose.Types.ObjectId;
const itemProjection = { _id: 1, productCode: 1, productName: 1, materialCode: 1, materialName: 1, componentCode: 1, componentName: 1, status: 1 };

// Read-only, keyset-paginated review. The source records, not inferred
// relationships, are returned; every later assignment still goes through
// the separately authorized transactional assignment endpoint.
const list = async (req, res) => {
  try {
    const { id } = req.params;
    const { source = 'balances', cursor, limit = '20' } = req.query;
    if (!mongoose.isObjectIdOrHexString(id) || Object.entries(req.query).some(([key, value]) => !['source', 'cursor', 'limit'].includes(key) || typeof value !== 'string') || !['balances', 'assignments'].includes(source) || !/^[1-9]\d?$/.test(limit) || Number(limit) > 25 || (cursor && (source === 'balances' ? !mongoose.isObjectIdOrHexString(cursor) : cursor.length > 200))) return res.status(400).json({ success: false, message: 'Invalid reconciliation filter' });
    const warehouse = await Warehouse.findById(id).select('_id warehouseCode warehouseName status').lean();
    if (!warehouse) return res.status(404).json({ success: false, message: 'Warehouse not found' });
    const oid = warehouse._id, collection = source === 'balances' ? Balance.collection : Assignment.collection;
    const filter = { warehouse: oid, ...(cursor ? { _id: { $gt: source === 'balances' ? new mongoose.Types.ObjectId(cursor) : cursor } } : {}) };
    const size = Number(limit);
    const records = await collection.find(filter, { projection: { _id: 1, warehouse: 1, itemType: 1, item: 1, quantity: 1, status: 1 } }).sort({ _id: 1 }).limit(size + 1).toArray();
    const rows = await Promise.all(records.slice(0, size).map(async (record) => {
      const flags = [];
      const valid = isId(record.warehouse) && String(record.warehouse) === String(oid) && isId(record.item) && typeof record.itemType === 'string' && Object.hasOwn(models, record.itemType);
      if (!valid) flags.push('MALFORMED_RELATIONSHIP');
      if (warehouse.status !== 'Active') flags.push('WAREHOUSE_INACTIVE');
      if (!valid) return { recordId: String(record._id), source, warehouse, itemType: typeof record.itemType === 'string' ? record.itemType : null, item: null, flags, canCreateAssignment: false };
      const key = `${String(oid)}:${record.itemType}:${String(record.item)}`;
      const [item, assignment, balances, transaction, relatedAssignments] = await Promise.all([
        models[record.itemType].collection.findOne({ _id: record.item }, { projection: itemProjection }),
        Assignment.collection.findOne({ _id: key }, { projection: { _id: 1, warehouse: 1, itemType: 1, item: 1, status: 1 } }),
        Balance.collection.find({ warehouse: oid, itemType: record.itemType, item: record.item }, { projection: { _id: 1, warehouse: 1, itemType: 1, item: 1, quantity: 1 } }).limit(2).toArray(),
        Transaction.collection.findOne({ warehouse: oid, itemType: record.itemType, item: record.item }, { projection: { _id: 1 } }),
        Assignment.collection.find(relationshipFilter(String(oid), record.itemType, String(record.item)), { projection: { _id: 1 } }).limit(2).toArray(),
      ]);
      const assignmentValid = assignment && isId(assignment.warehouse) && String(assignment.warehouse) === String(oid) && isId(assignment.item) && String(assignment.item) === String(record.item) && assignment.itemType === record.itemType && ['Active', 'Inactive'].includes(assignment.status);
      const balanceValid = (balance) => isId(balance.warehouse) && String(balance.warehouse) === String(oid) && isId(balance.item) && String(balance.item) === String(record.item) && balance.itemType === record.itemType && typeof balance.quantity === 'number' && Number.isFinite(balance.quantity) && balance.quantity >= 0;
      if (!item) flags.push('ITEM_MISSING'); else if (item.status !== 'Active') flags.push('ITEM_INACTIVE');
      if (assignment && !assignmentValid) flags.push('MALFORMED_ASSIGNMENT');
      if (relatedAssignments.length > 1 || relatedAssignments.some((related) => related._id !== key)) flags.push('AMBIGUOUS_ASSIGNMENTS');
      if (balances.length > 1) flags.push('AMBIGUOUS_BALANCES');
      if (balances.some((balance) => !balanceValid(balance))) flags.push('MALFORMED_BALANCE');
      if (source === 'balances' && !assignment) flags.push('BALANCE_WITHOUT_ASSIGNMENT');
      if (source === 'balances' && assignmentValid && assignment.status === 'Inactive') flags.push('BALANCE_WITH_INACTIVE_ASSIGNMENT');
      if (source === 'assignments' && assignmentValid && assignment.status === 'Active' && !balances.length) flags.push('ACTIVE_ASSIGNMENT_WITHOUT_BALANCE');
      if (source === 'assignments' && String(record._id) !== key) flags.push('MALFORMED_ASSIGNMENT');
      return { recordId: String(record._id), source, warehouse, itemType: record.itemType, item: item || { _id: record.item }, assignmentStatus: assignmentValid ? assignment.status : null, quantity: source === 'balances' && balanceValid(record) ? record.quantity : null, hasHistoricalTransaction: Boolean(transaction), flags, canCreateAssignment: source === 'balances' && !assignment && relatedAssignments.length === 0 && Boolean(item && item.status === 'Active' && warehouse.status === 'Active') && balances.length === 1 && balanceValid(balances[0]) };
    }));
    const nextCursor = records.length > size ? String(records[size - 1]._id) : null;
    return res.json({ success: true, data: rows, nextCursor, source, warehouse });
  } catch (_) { return res.status(503).json({ success: false, message: 'Reconciliation unavailable' }); }
};
module.exports = { list };
