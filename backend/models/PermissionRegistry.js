const mongoose = require('mongoose');

const actionKeys = ['view', 'create', 'edit', 'delete', 'approve', 'submit', 'assign', 'export'];

const actionDecisionSchema = new mongoose.Schema(
  Object.fromEntries(actionKeys.map((key) => [key, { type: Boolean, required: true }])),
  { _id: false }
);

const permissionSchema = new mongoose.Schema({
  roleKey: { type: String, required: true },
  moduleKey: { type: String, required: true },
  decisions: { type: actionDecisionSchema, required: true },
}, { _id: false });

const roleSnapshotSchema = new mongoose.Schema({
  key: { type: String, required: true },
  displayName: { type: String, required: true },
  parentRoleKey: { type: String, default: null },
}, { _id: false });

const namedKeySchema = new mongoose.Schema({
  key: { type: String, required: true },
  displayName: { type: String, required: true },
}, { _id: false });

// A published registry is an immutable-in-practice snapshot of a workbook
// version. Later phases may read it for authorization, but this phase only
// creates and validates the canonical definitions.
const permissionRegistrySchema = new mongoose.Schema({
  version: { type: String, required: true, unique: true, immutable: true },
  active: { type: Boolean, default: true },
  source: {
    workbookFile: { type: String, required: true },
    checksum: { type: String, required: true },
  },
  roles: { type: [roleSnapshotSchema], required: true },
  modules: { type: [namedKeySchema], required: true },
  actions: { type: [namedKeySchema], required: true },
  permissions: { type: [permissionSchema], required: true },
  legacyRoleAliases: [{
    legacyRole: { type: String, required: true },
    roleKey: { type: String, required: true },
  }],
  policyMetadata: {
    managerScope: { type: String, enum: ['company_wide'], required: true },
    subscriptionManagementModule: { type: String, required: true },
    permissionInheritance: { type: Boolean, required: true, default: false },
  },
}, { timestamps: true, minimize: false });

permissionRegistrySchema.index({ 'permissions.roleKey': 1, 'permissions.moduleKey': 1 });

module.exports = mongoose.model('PermissionRegistry', permissionRegistrySchema);
