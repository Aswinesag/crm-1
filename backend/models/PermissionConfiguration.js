const mongoose = require('mongoose');

const overrideSchema = new mongoose.Schema({
  roleKey: { type: String, required: true }, moduleKey: { type: String, required: true },
  actionKey: { type: String, required: true }, value: { type: Boolean, required: true },
}, { _id: false });

const schema = new mongoose.Schema({
  _id: { type: String, default: 'active' },
  version: { type: Number, required: true, min: 1 },
  baselineChecksum: { type: String, required: true },
  registryVersion: { type: String, required: true },
  overrides: { type: [overrideSchema], required: true },
}, { timestamps: true, versionKey: false });

module.exports = mongoose.model('PermissionConfiguration', schema);
