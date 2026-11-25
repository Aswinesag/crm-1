const Product = require('../../models/Product');
const RawMaterial = require('../../models/RawMaterial');
const Component = require('../../models/Component');
const InventoryBalance = require('../../models/InventoryBalance');
const InventoryTransaction = require('../../models/InventoryTransaction');
const Warehouse = require('../../models/Warehouse');

const itemName = (item) => item?.productName || item?.materialName || item?.componentName || 'Unknown item';
const key = (type, id) => `${type}:${id}`;

const stockState = async () => {
  const [products, materials, components, balances] = await Promise.all([Product.find({ status: 'Active' }).lean(), RawMaterial.find({ status: 'Active' }).lean(), Component.find({ status: 'Active' }).lean(), InventoryBalance.find().lean()]);
  const items = [...products.map((item) => ({ ...item, itemType: 'Product' })), ...materials.map((item) => ({ ...item, itemType: 'RawMaterial' })), ...components.map((item) => ({ ...item, itemType: 'Component' }))];
  const quantities = new Map(); balances.forEach((balance) => quantities.set(key(balance.itemType, balance.item), (quantities.get(key(balance.itemType, balance.item)) || 0) + Number(balance.quantity || 0)));
  const low = items.filter((item) => { const qty = quantities.get(key(item.itemType, item._id)) || 0; return qty > 0 && qty <= Number(item.reorderLevel || 0); });
  const out = items.filter((item) => (quantities.get(key(item.itemType, item._id)) || 0) === 0);
  return { items, quantities, low, out, balances };
};

const getDashboardSummary = async (_req, res) => {
  try {
    const [state, warehouses, transactionCount] = await Promise.all([stockState(), Warehouse.countDocuments({ status: 'Active' }), InventoryTransaction.countDocuments()]);
    const totalQuantity = state.balances.reduce((total, balance) => total + Number(balance.quantity || 0), 0);
    res.json({ success: true, data: { totalItems: state.items.length, totalStockQuantity: totalQuantity, lowStockCount: state.low.length, outOfStockCount: state.out.length, activeWarehouses: warehouses, transactionCount } });
  } catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load dashboard summary' }); }
};

const getRecentTransactions = async (_req, res) => {
  try { const data = await InventoryTransaction.find().sort('-createdAt').limit(20).populate('item', 'productName materialName componentName').populate('warehouse', 'warehouseName warehouseCode').populate('performedBy', 'name').lean(); res.json({ success: true, data: data.map((row) => ({ ...row, itemName: itemName(row.item) })) }); }
  catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load transactions' }); }
};

const getStockOverview = async (_req, res) => {
  try { const state = await stockState(); res.json({ success: true, data: { totalItems: state.items.length, inStock: state.items.length - state.low.length - state.out.length, lowStock: state.low.length, outOfStock: state.out.length, totalQuantity: state.balances.reduce((total, row) => total + Number(row.quantity || 0), 0) } }); }
  catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load stock overview' }); }
};

const getTopMaterials = async (_req, res) => {
  try {
    const rows = await InventoryTransaction.find().sort('-createdAt').limit(1000).populate('item', 'productName materialName componentName').lean(); const totals = new Map();
    rows.forEach((row) => { const id = key(row.itemType, row.item?._id || row.item); const current = totals.get(id) || { itemType: row.itemType, itemName: itemName(row.item), movementCount: 0, totalMoved: 0 }; current.movementCount += 1; current.totalMoved += Number(row.quantity || 0); totals.set(id, current); });
    res.json({ success: true, data: [...totals.values()].sort((a, b) => b.totalMoved - a.totalMoved).slice(0, 10) });
  } catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load top inventory items' }); }
};

const getMonthlyReport = async (_req, res) => {
  try {
    const start = new Date(); start.setMonth(start.getMonth() - 5, 1); start.setHours(0, 0, 0, 0);
    const rows = await InventoryTransaction.find({ createdAt: { $gte: start } }).select('createdAt quantity movementType').lean(); const months = new Map();
    rows.forEach((row) => { const label = new Date(row.createdAt).toLocaleString('en-IN', { month: 'short', year: 'numeric' }); const data = months.get(label) || { month: label, stockIn: 0, stockOut: 0 }; if (['StockIn', 'TransferIn', 'AdjustmentIncrease'].includes(row.movementType)) data.stockIn += Number(row.quantity || 0); else data.stockOut += Number(row.quantity || 0); months.set(label, data); });
    res.json({ success: true, data: [...months.values()] });
  } catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load monthly report' }); }
};

const getLowStockDashboardList = async (_req, res) => {
  try { const state = await stockState(); const data = state.low.map((item) => ({ _id: item._id, itemType: item.itemType, itemName: itemName(item), currentStock: state.quantities.get(key(item.itemType, item._id)) || 0, reorderLevel: Number(item.reorderLevel || 0) })); res.json({ success: true, data }); }
  catch (error) { res.status(500).json({ success: false, message: error.message || 'Unable to load low-stock items' }); }
};

module.exports = { getDashboardSummary, getRecentTransactions, getStockOverview, getTopMaterials, getMonthlyReport, getLowStockDashboardList };
