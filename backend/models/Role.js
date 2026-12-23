const mongoose = require('mongoose');

// Canonical RBAC role identities. These records are registry-managed; they do
// not replace the legacy User.role string until the dedicated migration phase.
const roleSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, trim: true, immutable: true },
  displayName: { type: String, required: true, trim: true },
  parentRoleKey: { type: String, default: null },
  active: { type: Boolean, default: true },
  registryVersion: { type: String, required: true },
  sourceChecksum: { type: String, required: true },
}, { timestamps: true });

module.exports = mongoose.model('Role', roleSchema);
