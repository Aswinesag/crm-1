const Product = require('../../models/Product');
const RawMaterial = require('../../models/RawMaterial');
const Component = require('../../models/Component');
const Warehouse = require('../../models/Warehouse');
const InventoryBalance = require('../../models/InventoryBalance');
const InventoryTransaction = require('../../models/InventoryTransaction');
const GRN = require('../../models/grn/grnModel');

const label = (item) => item?.productName || item?.materialName || item?.componentName || 'Unknown item';
const key = (type, item) => `${type}:${item}`;

const getInventoryDashboard = async (_req, res) => {
  try {
    const [products, materials, components, warehouses, balances, recentMovements, recentGRNs] = await Promise.all([
      Product.find({ status: 'Active' }).lean(), RawMaterial.find({ status: 'Active' }).lean(), Component.find({ status: 'Active' }).lean(), Warehouse.countDocuments({ status: 'Active' }), InventoryBalance.find().lean(),
      InventoryTransaction.find().sort('-createdAt').limit(10).populate('item', 'productName materialName componentName').populate('warehouse', 'warehouseName').lean(), GRN.find().sort('-createdAt').limit(10).populate('purchaseOrder', 'poNumber').lean(),
    ]);
    const items = [...products.map((item) => ({ ...item, itemType: 'Product' })), ...materials.map((item) => ({ ...item, itemType: 'RawMaterial' })), ...components.map((item) => ({ ...item, itemType: 'Component' }))];
    const quantities = new Map(); balances.forEach((row) => quantities.set(key(row.itemType, row.item), (quantities.get(key(row.itemType, row.item)) || 0) + Number(row.quantity || 0)));
    const stock = (item) => quantities.get(key(item.itemType, item._id)) || 0;
    const lowStockMaterials = items.filter((item) => stock(item) > 0 && stock(item) <= Number(item.reorderLevel || 0)).map((item) => ({ ...item, currentStock: stock(item), materialName: label(item), minimumStock: item.reorderLevel }));
    const outOfStockMaterials = items.filter((item) => stock(item) === 0).map((item) => ({ ...item, currentStock: 0, materialName: label(item), minimumStock: item.reorderLevel }));
    res.json({ success: true, dashboard: { totalMaterials: items.length, totalWarehouses: warehouses, totalStock: balances.reduce((total, row) => total + Number(row.quantity || 0), 0), lowStockCount: lowStockMaterials.length, outOfStockCount: outOfStockMaterials.length, lowStockMaterials, recentMovements: recentMovements.map((row) => ({ ...row, itemName: label(row.item) })), recentGRNs } });
  } catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load inventory dashboard' }); }
};

const getInventoryTrends = async (_req, res) => {
  try { const data = await InventoryTransaction.aggregate([{ $group: { _id: { year: { $year: '$createdAt' }, month: { $month: '$createdAt' }, movementType: '$movementType' }, quantity: { $sum: '$quantity' } } }, { $sort: { '_id.year': 1, '_id.month': 1 } }]); res.json({ success: true, data }); }
  catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load inventory trends' }); }
};

const getWarehouseUtilization = async (_req, res) => {
  try { const data = await InventoryBalance.aggregate([{ $group: { _id: '$warehouse', totalQuantity: { $sum: '$quantity' }, itemCount: { $sum: 1 } } }, { $lookup: { from: 'warehouses', localField: '_id', foreignField: '_id', as: 'warehouse' } }, { $unwind: { path: '$warehouse', preserveNullAndEmptyArrays: true } }, { $project: { _id: 0, warehouseId: '$_id', warehouseName: '$warehouse.warehouseName', totalQuantity: 1, itemCount: 1 } }]); res.json({ success: true, data }); }
  catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load warehouse utilization' }); }
};

module.exports = { getInventoryDashboard, getInventoryTrends, getWarehouseUtilization };
