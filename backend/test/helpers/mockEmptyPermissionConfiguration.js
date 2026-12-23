// Test-only preload: mock suites exercise the unchanged workbook baseline.
// Replica-set tests must never load this helper.
const Configuration = require('../../models/PermissionConfiguration');
Configuration.findById = () => ({ session() { return this; }, lean: async () => null });
