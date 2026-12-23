const mongoose = require("mongoose");

const ticketSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    // The creator and the support agent are independent relationships.
    assignedAgent: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      required: true,
    },
    category: {
      type: String,
      required: true,
    },
    image: {
      type: String, // Cloudinary URL
    },
    comments: [{
      author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      text: { type: String, required: true, trim: true, maxlength: 2000 },
      createdAt: { type: Date, default: Date.now, required: true },
    }],
     status: {
      type: String,
      enum: ["active", "pending", "closed"],
      default: "active",
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Ticket", ticketSchema);
