const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  type: { type: String, required: true, trim: true, maxlength: 80, index: true },
  description: { type: String, required: true, trim: true, maxlength: 2000 },
  user: { type: String, trim: true, maxlength: 160, default: "System" },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  leadId: { type: mongoose.Schema.Types.ObjectId, ref: "Lead", default: null },
  leadIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Lead" }],
  details: { type: mongoose.Schema.Types.Mixed, default: {} },
  readBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
}, { timestamps: true });

schema.index({ createdAt: -1 });
module.exports = mongoose.models.ActivityLog || mongoose.model("ActivityLog", schema);
