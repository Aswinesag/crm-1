const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 2000, default: "" },
  date: { type: Date, required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  leadId: { type: mongoose.Schema.Types.ObjectId, ref: "Lead", default: null },
  createby: { type: String, trim: true, maxlength: 160, default: "" },
  gmeetLink: { type: String, trim: true, maxlength: 1000, default: "" },
}, { timestamps: true });

schema.index({ userId: 1, date: 1 });
module.exports = mongoose.models.Reminder || mongoose.model("Reminder", schema);
