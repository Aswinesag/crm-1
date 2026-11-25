const Product = require('../../models/Product');
const RawMaterial = require('../../models/RawMaterial');
const Component = require('../../models/Component');
const InventoryBalance = require('../../models/InventoryBalance');
const InventoryTransaction = require('../../models/InventoryTransaction');
const Vendor = require('../../models/Vendor');
const Warehouse = require('../../models/Warehouse');
const PurchaseOrder = require('../../models/PurchaseOrder');
const PurchaseRequisition = require('../../models/PurchaseRequisition');

const itemLabel = (item) => item.productName || item.materialName || item.componentName || 'Unknown item';
const itemKey = (type, id) => `${type}:${id}`;

const inventorySnapshot = async () => {
  const [products, rawMaterials, components, balances] = await Promise.all([
    Product.find({ status: 'Active' }).populate('category', 'name').lean(),
    RawMaterial.find({ status: 'Active' }).populate('category', 'name').lean(),
    Component.find({ status: 'Active' }).populate('category', 'name').lean(),
    InventoryBalance.find().populate('item').lean(),
  ]);
  const all = [
    ...products.map((item) => ({ ...item, itemType: 'Product' })),
    ...rawMaterials.map((item) => ({ ...item, itemType: 'RawMaterial' })),
    ...components.map((item) => ({ ...item, itemType: 'Component' })),
  ];
  const quantities = new Map();
  balances.forEach((balance) => quantities.set(itemKey(balance.itemType, balance.item?._id || balance.item), (quantities.get(itemKey(balance.itemType, balance.item?._id || balance.item)) || 0) + Number(balance.quantity || 0)));
  const lowStockItems = all.filter((item) => { const qty = quantities.get(itemKey(item.itemType, item._id)) || 0; return qty > 0 && qty <= Number(item.reorderLevel || 0); }).map((item) => ({ materialName: itemLabel(item), currentStock: quantities.get(itemKey(item.itemType, item._id)) || 0, reorderLevel: Number(item.reorderLevel || 0), itemType: item.itemType }));
  const outOfStockItems = all.filter((item) => (quantities.get(itemKey(item.itemType, item._id)) || 0) === 0);
  const categoryDistribution = new Map();
  all.forEach((item) => { const name = item.category?.name || 'Uncategorised'; categoryDistribution.set(name, (categoryDistribution.get(name) || 0) + 1); });
  return { all, balances, quantities, lowStockItems, outOfStockItems, categoryDistribution: [...categoryDistribution].map(([name, value]) => ({ name, value })) };
};

const getERPSummary = async (_req, res) => {
  try {
    const [snapshot, totalVendors, totalWarehouses, totalPOs, recentTransactions] = await Promise.all([
      inventorySnapshot(), Vendor.countDocuments({ status: 'ACTIVE' }), Warehouse.countDocuments({ status: 'Active' }), PurchaseOrder.countDocuments(),
      InventoryTransaction.find().sort('-createdAt').limit(8).populate('item', 'productName materialName componentName').lean(),
    ]);
    const months = new Map(); recentTransactions.forEach((transaction) => { const month = new Date(transaction.createdAt).toLocaleString('en-IN', { month: 'short', year: 'numeric' }); const sign = ['StockOut', 'TransferOut', 'AdjustmentDecrease'].includes(transaction.movementType) ? -1 : 1; months.set(month, (months.get(month) || 0) + sign * Number(transaction.quantity || 0)); });
    const recentActivities = recentTransactions.map((transaction) => ({ type: transaction.movementType, description: `${itemLabel(transaction.item || {})}: ${transaction.quantity} (${transaction.referenceType || 'Manual'})`, createdAt: transaction.createdAt }));
    res.json({ success: true, data: { totalMaterials: snapshot.all.length, totalVendors, totalWarehouses, totalPOs, lowStockMaterials: snapshot.lowStockItems.length, outOfStockMaterials: snapshot.outOfStockItems.length, inventoryTrend: [...months].map(([month, stock]) => ({ month, stock })), categoryDistribution: snapshot.categoryDistribution, recentActivities, lowStockItems: snapshot.lowStockItems.slice(0, 8) } });
  } catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load ERP summary' }); }
};

const getPurchaseSummary = async (_req, res) => {
  try {
    const [requisitions, orders] = await Promise.all([PurchaseRequisition.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]), PurchaseOrder.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])]);
    res.json({ success: true, data: { requisitions: requisitions.map((row) => ({ status: row._id, count: row.count })), purchaseOrders: orders.map((row) => ({ status: row._id, count: row.count })) } });
  } catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load purchase summary' }); }
};

const getWarehouseSummary = async (_req, res) => {
  try {
    const data = await InventoryBalance.aggregate([{ $group: { _id: '$warehouse', distinctItems: { $addToSet: { itemType: '$itemType', item: '$item' } }, totalQuantity: { $sum: '$quantity' } } }, { $lookup: { from: 'warehouses', localField: '_id', foreignField: '_id', as: 'warehouse' } }, { $unwind: { path: '$warehouse', preserveNullAndEmptyArrays: true } }, { $project: { _id: 0, warehouseId: '$_id', warehouseName: '$warehouse.warehouseName', warehouseCode: '$warehouse.warehouseCode', itemCount: { $size: '$distinctItems' }, totalQuantity: 1 } }]);
    res.json({ success: true, data });
  } catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load warehouse summary' }); }
};

const getTopVendors = async (_req, res) => {
  try {
    const data = await PurchaseOrder.aggregate([{ $group: { _id: '$vendorId', purchaseOrderCount: { $sum: 1 }, lastOrderAt: { $max: '$createdAt' } } }, { $sort: { purchaseOrderCount: -1, lastOrderAt: -1 } }, { $limit: 10 }, { $lookup: { from: 'vendors', localField: '_id', foreignField: '_id', as: 'vendor' } }, { $unwind: { path: '$vendor', preserveNullAndEmptyArrays: true } }, { $project: { _id: 0, vendorId: '$_id', vendorCode: '$vendor.vendorCode', vendorName: '$vendor.vendorName', purchaseOrderCount: 1, lastOrderAt: 1 } }]);
    res.json({ success: true, data });
  } catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load top vendors' }); }
};

module.exports = { getERPSummary, getPurchaseSummary, getWarehouseSummary, getTopVendors };
