const mongoose = require('mongoose');
const Product = require('../models/Product');
const RawMaterial = require('../models/RawMaterial');
const Component = require('../models/Component');
const Category = require('../models/Category');
const SubCategory = require('../models/SubCategory');
const Brand = require('../models/Brand');
const Unit = require('../models/Unit');
const HsnCode = require('../models/HsnCode');
const Warehouse = require('../models/Warehouse');
const WarehouseMembership = require('../models/WarehouseMembership');
const Assignment = require('../models/WarehouseItemAssignment');
const Balance = require('../models/InventoryBalance');
const InventoryTransaction = require('../models/InventoryTransaction');
const InventoryAudit = require('../models/InventoryAudit');
const Vendor = require('../models/Vendor');
const RFQ = require('../models/RFQ');
const PurchaseOrder = require('../models/PurchaseOrder');
const GRN = require('../models/grn/grnModel');
const PurchaseBill = require('../models/PurchaseBill');
const AccountsPayable = require('../models/AccountsPayable');
const SupplierPayment = require('../models/SupplierPayment');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Subscription = require('../models/Subscription');
const SubscriptionReminder = require('../models/SubscriptionReminder');
const { lockCurrentActor } = require('./warehouseScopedTransfer');

const itemModels = [Product, RawMaterial, Component];
const references = {
  category: { model: Category, checks: [[SubCategory, 'category'], ...itemModels.map((model) => [model, 'category'])] },
  subcategory: { model: SubCategory, checks: [[Product, 'subCategory']] },
  brand: { model: Brand, checks: [[Product, 'brand']] },
  unit: { model: Unit, checks: itemModels.map((model) => [model, 'unit']) },
  hsn: { model: HsnCode, checks: itemModels.map((model) => [model, 'hsnCode']) },
  warehouse: { model: Warehouse, checks: [[WarehouseMembership, 'warehouse'], [Assignment, 'warehouse'], [Balance, 'warehouse'], [InventoryTransaction, 'warehouse'], [InventoryAudit, 'warehouse'], [PurchaseOrder, 'warehouseId'], [GRN, 'warehouse']] },
  vendor: { model: Vendor, checks: [[RFQ, 'vendorIds'], [RFQ, 'quotations.vendor'], [PurchaseOrder, 'vendorId'], [GRN, 'vendor'], [PurchaseBill, 'supplier'], [AccountsPayable, 'supplier'], [SupplierPayment, 'supplier']] },
  grn: { model: GRN, checks: [[PurchaseBill, 'grnsConsidered']] },
  purchaseBill: { model: PurchaseBill, checks: [[AccountsPayable, 'purchaseBill'], [SupplierPayment, 'allocations.purchaseBill']] },
  invoice: { model: Invoice, checks: [[Payment, 'invoice'], [Subscription, 'invoice'], [Subscription, 'nextRenewalInvoice'], [SubscriptionReminder, 'relatedInvoice']] },
};
const error = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, publicCode: code });

// Catalogue writers and lifecycle updates contend on these same documents.
// HSN currently has no inactive status, so only its existence is enforced.
// The acquisition order is shared by all callers to limit write conflicts.
const lockCatalogueReferences = async (data, session, { allowInactiveCategory = false } = {}) => {
  if (!session?.inTransaction()) throw error(503, 'REFERENCE_INTEGRITY_UNAVAILABLE', 'Reference integrity requires a transaction.');
  const specs = [
    ['brand', Brand, data.brand, true],
    ['category', Category, data.category, true],
    ['hsnCode', HsnCode, data.hsnCode, false],
    ['subCategory', SubCategory, data.subCategory, true],
    ['unit', Unit, data.unit, true],
  ];
  for (const [field, model, id, hasStatus] of specs) {
    if (id == null || id === '') continue;
    if (!mongoose.isObjectIdOrHexString(id)) throw error(400, 'INVALID_REFERENCE', 'Invalid catalogue reference.');
    const filter = { _id: id, ...(hasStatus ? { status: field === 'category' && allowInactiveCategory ? { $in: ['Active', 'Inactive'] } : 'Active' } : {}) };
    if (hasStatus) filter.$expr = { $eq: [{ $type: '$status' }, 'string'] };
    if (field === 'subCategory') {
      if (!mongoose.isObjectIdOrHexString(data.category)) throw error(400, 'INVALID_REFERENCE', 'Invalid catalogue reference.');
      filter.category = data.category;
      filter.$expr = { $and: [{ $eq: [{ $type: '$status' }, 'string'] }, { $eq: [{ $type: '$category' }, 'objectId'] }] };
    }
    const found = await model.findOneAndUpdate(filter, { $inc: { __v: 1 } }, { session, new: true, timestamps: false });
    if (!found) throw error(404, 'REFERENCE_UNAVAILABLE', 'Catalogue reference is unavailable.');
  }
};

// Existing reference creators do not all coordinate with deletion. Therefore
// an empty reference scan cannot authorize deletion: a creator could race it.
// Block uncoordinated hard deletes until every relevant writer shares a guard.
const assertHardDeleteSafe = async (kind, id) => {
  const entry = references[kind];
  if (!entry || !mongoose.isObjectIdOrHexString(id)) throw error(400, 'INVALID_ENTITY', 'Invalid entity ID');
  const oid = new mongoose.Types.ObjectId(String(id));
  try {
    const entity = await entry.model.collection.findOne({ _id: oid }, { projection: { _id: 1, ...(kind === 'invoice' ? { invoiceNumber: 1 } : {}) }, maxTimeMS: 2000 });
    if (!entity) throw error(404, 'ENTITY_NOT_FOUND', 'Record not found');
    for (const [model, field] of entry.checks) {
      if (await model.collection.findOne({ [field]: oid }, { projection: { _id: 1 }, maxTimeMS: 2000 })) throw error(409, 'ENTITY_REFERENCED', 'Record is referenced by historical or active business records and cannot be deleted.');
    }
    if ((kind === 'grn' && await InventoryTransaction.collection.findOne({ referenceType: 'GRN', referenceId: String(oid) }, { projection: { _id: 1 }, maxTimeMS: 2000 })) || (kind === 'invoice' && typeof entity.invoiceNumber === 'string' && await Payment.collection.findOne({ invoiceNumber: entity.invoiceNumber }, { projection: { _id: 1 }, maxTimeMS: 2000 }))) throw error(409, 'ENTITY_REFERENCED', 'Record is referenced by historical or active business records and cannot be deleted.');
  } catch (failure) {
    if (failure.publicCode) throw failure;
    throw error(503, 'REFERENCE_INTEGRITY_UNAVAILABLE', 'Reference integrity could not be verified.');
  }
  throw error(503, 'REFERENCE_INTEGRITY_UNAVAILABLE', 'Hard deletion is unavailable until reference creation is safely coordinated.');
};

// Product master create/update are the only application writers of
// Product.brand. They lock this same brand document in their transactions.
// Never reuse this narrower guarantee for another reference type.
const deleteUnreferencedBrand = async (id, actor, sessionVersion) => {
  if (!mongoose.isObjectIdOrHexString(id)) throw error(400, 'INVALID_ENTITY', 'Invalid entity ID');
  let session;
  try {
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      await lockCurrentActor(actor, sessionVersion, session);
      const brand = await Brand.findOneAndUpdate({ _id: id }, { $inc: { __v: 1 } }, { session, new: true, timestamps: false });
      if (!brand) throw error(404, 'ENTITY_NOT_FOUND', 'Record not found');
      // Treat legacy string/embedded identities as references too; a malformed
      // historical representation is never a reason to allow deletion.
      const identity = String(brand._id);
      if (await Product.collection.findOne({ $or: [{ brand: brand._id }, { brand: { $regex: `^${identity}$`, $options: 'i' } }, { 'brand._id': brand._id }, { 'brand._id': { $regex: `^${identity}$`, $options: 'i' } }] }, { session, projection: { _id: 1 }, maxTimeMS: 2000 })) throw error(409, 'ENTITY_REFERENCED', 'Record is referenced by historical or active business records and cannot be deleted.');
      const result = await Brand.deleteOne({ _id: brand._id }, { session });
      if (result.deletedCount !== 1) throw error(503, 'REFERENCE_INTEGRITY_UNAVAILABLE', 'Reference integrity could not be verified.');
    });
  } catch (failure) {
    if (failure.publicCode || failure.statusCode === 401) throw failure;
    throw error(503, 'REFERENCE_INTEGRITY_UNAVAILABLE', 'Reference integrity could not be verified.');
  } finally { if (session) await session.endSession(); }
};
module.exports = { assertHardDeleteSafe, deleteUnreferencedBrand, lockCatalogueReferences };
