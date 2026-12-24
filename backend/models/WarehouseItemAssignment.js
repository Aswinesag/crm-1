const mongoose = require('mongoose');

// One deterministic key per warehouse/type/item uses MongoDB's built-in _id
// uniqueness and does not depend on a new separately deployed index.
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  warehouse: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true, immutable: true },
  itemType: { type: String, enum: ['Product', 'RawMaterial', 'Component'], required: true, immutable: true },
  item: { type: mongoose.Schema.Types.ObjectId, refPath: 'itemType', required: true, immutable: true },
  status: { type: String, enum: ['Active', 'Inactive'], required: true, default: 'Active' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  deactivatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  deactivatedAt: { type: Date, default: null },
  reason: { type: String, trim: true, maxlength: 250, default: '' },
  guardVersion: { type: Number, default: 0, select: false },
}, { timestamps: true });

module.exports = mongoose.models.WarehouseItemAssignment || mongoose.model('WarehouseItemAssignment', schema);
