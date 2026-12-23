const mongoose = require('mongoose');

// The compound identity is encoded into MongoDB's built-in unique _id, so no
// implicit Mongoose auto-index or separate production migration is assumed.
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  warehouse: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true, immutable: true },
  assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });
module.exports = mongoose.models.WarehouseMembership || mongoose.model('WarehouseMembership', schema);
