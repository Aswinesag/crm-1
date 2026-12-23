const mongoose = require('mongoose');

// A single, internal coordination record.  It has no application-facing API
// and exists solely to make concurrent Super Admin removal transactions contend
// on the same document.
const superAdminGuardSchema = new mongoose.Schema({
  _id: { type: String, immutable: true },
  revision: { type: Number, required: true, default: 0 },
}, { timestamps: true, versionKey: false });

module.exports = mongoose.model('SuperAdminGuard', superAdminGuardSchema);
