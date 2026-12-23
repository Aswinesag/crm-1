const mongoose = require('mongoose');

// Storage identifiers and ownership are generated exclusively by the server.
const ticketAttachmentSchema = new mongoose.Schema({
  ticket: { type: mongoose.Schema.Types.ObjectId, ref: 'Ticket', required: true, immutable: true },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  bytes: { type: Buffer, required: true, immutable: true, select: false },
  filename: { type: String, required: true, maxlength: 160 },
  mime: { type: String, required: true },
  size: { type: Number, required: true },
}, { timestamps: true });

module.exports = mongoose.model('TicketAttachment', ticketAttachmentSchema);
