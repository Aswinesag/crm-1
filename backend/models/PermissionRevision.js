const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  _id: { type: Number, required: true },
  previousVersion: { type: Number, required: true },
  operation: { type: String, enum: ['update', 'reset', 'rollback'], required: true },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  baselineChecksum: { type: String, required: true },
  registryVersion: { type: String, required: true },
  overrides: { type: [mongoose.Schema.Types.Mixed], required: true },
  changes: { type: [mongoose.Schema.Types.Mixed], required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

module.exports = mongoose.model('PermissionRevision', schema);
