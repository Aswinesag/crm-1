const mongoose = require('mongoose');

// The primary key coordinates retries without adding a production index.
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  request: { type: String, required: true },
  result: { type: mongoose.Schema.Types.Mixed, required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });
module.exports = mongoose.model('InventoryMutationReceipt', schema);
