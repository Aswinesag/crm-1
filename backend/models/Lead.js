const mongoose = require("mongoose");

const noteSchema = new mongoose.Schema({
  text: { type: String, required: true, trim: true, maxlength: 2000 },
  author: { type: String, required: true, trim: true, maxlength: 160 },
}, { timestamps: true });

const productSchema = new mongoose.Schema({
  productName: { type: String, trim: true, maxlength: 200, default: "" },
  serialNumbers: { type: String, trim: true, maxlength: 500, default: "" },
  quantity: { type: Number, min: 0, default: 1 },
  invoiceNo: { type: String, trim: true, maxlength: 100, default: "" },
}, { _id: true });

const leadSchema = new mongoose.Schema({
  // Write-conflict guard for scoped related-resource mutations.
  scopeGuardVersion: { type: Number, default: 0, select: false },
  name: { type: String, required: true, trim: true, maxlength: 160, index: true },
  firstName: { type: String, required: true, trim: true, maxlength: 80 },
  lastName: { type: String, required: true, trim: true, maxlength: 80 },
  company: { type: String, required: true, trim: true, maxlength: 180, index: true },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, index: true },
  phone: { type: String, required: true, trim: true, maxlength: 40 },
  source: {
    type: String,
    enum: ["IndiaMart", "Facebook", "JustDial", "LinkedIn", "Website", "Instagram", "Email", "Referral", "Other"],
    default: "Other",
  },
  status: {
    type: String,
    enum: ["Yet to Start", "Work In Progress", "Opportunity", "Enquiry", "Quotation", "Quotation Sent", "Follow-up", "Converted", "Lost", "deleted"],
    default: "Work In Progress",
    index: true,
  },
  priority: { type: String, enum: ["Low", "Medium", "High"], default: "Medium" },
  assignedTo: { type: String, trim: true, maxlength: 160, default: "" },
  engineer_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  createdBy: { type: String, required: true, trim: true, maxlength: 160, index: true },
  coordinator_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  country: { type: String, required: true, trim: true, maxlength: 100 },
  state: { type: String, required: true, trim: true, maxlength: 100 },
  city: { type: String, required: true, trim: true, maxlength: 100 },
  address: { type: String, required: true, trim: true, maxlength: 500 },
  description: { type: String, trim: true, maxlength: 4000, default: "" },
  failedReason: { type: String, trim: true, maxlength: 500, default: "" },
  failedMessage: { type: String, trim: true, maxlength: 2000, default: "" },
  failedDate: { type: Date, default: null },
  products: { type: [productSchema], default: [] },
  notes: { type: [noteSchema], default: [] },

  // Commercial quotation data is retained because the existing CRM quotation
  // screen persists it on the lead. Delivery lifecycle fields intentionally
  // remain outside this model and are owned by Delivery & Dispatch.
  quoteMessage: { type: String, trim: true, maxlength: 2000, default: "" },
  selectedCompany: { type: String, enum: ["SMIE", "FLOQ"], default: "SMIE" },
  quotationId: { type: String, trim: true, maxlength: 100, default: "" },
  quoteDate: { type: Date, default: null },
  quoteSenderName: { type: String, trim: true, maxlength: 160, default: "" },
  quoteSenderNumber: { type: String, trim: true, maxlength: 40, default: "" },
  quoteSenderEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: "" },
  quotePumpName: { type: String, trim: true, maxlength: 200, default: "" },
  quoteAddress: { type: String, trim: true, maxlength: 500, default: "" },
  quoteBranchName: { type: String, trim: true, maxlength:120, default: "" },
  partnerLogo: { type: String, trim: true, maxlength: 1000, default: "" },
  partnerName: { type: String, trim: true, maxlength: 200, default: "" },
  tag: { type: Number, default: null },
  qty: { type: Number, default: null },
  application: { type: String, trim: true, maxlength: 500, default: "" },
  liquid: { type: String, trim: true, maxlength: 500, default: "" },
  flowm: { type: String, trim: true, maxlength: 100, default: "" },
  headm: { type: String, trim: true, maxlength: 100, default: "" },
  density: { type: Number, default: null },
  suctionPR: { type: String, trim: true, maxlength: 100, default: "" },
  duty: { type: String, trim: true, maxlength: 300, default: "" },
  make: { type: String, trim: true, maxlength: 160, default: "" },
  pumpModel: { type: String, trim: true, maxlength: 160, default: "" },
  pumpSize: { type: String, trim: true, maxlength: 160, default: "" },
  capacity: { type: String, trim: true, maxlength: 160, default: "" },
  dischargePressure: { type: String, trim: true, maxlength: 160, default: "" },
  reliefValue: { type: String, trim: true, maxlength: 160, default: "" },
  reliefValueSetPressure: { type: String, trim: true, maxlength: 160, default: "" },
  shaftSeal: { type: String, trim: true, maxlength: 160, default: "" },
  Bearing: { type: String, trim: true, maxlength: 160, default: "" },
  operatingTem: { type: String, trim: true, maxlength: 100, default: "" },
  designTem: { type: String, trim: true, maxlength: 100, default: "" },
  hydrotestTem: { type: String, trim: true, maxlength: 100, default: "" },
  mounting: { type: String, trim: true, maxlength: 160, default: "" },
  drive: { type: String, trim: true, maxlength: 160, default: "" },
  BKWDutyPoint: { type: String, trim: true, maxlength: 100, default: "" },
  BKWRVSetPressure: { type: String, trim: true, maxlength: 100, default: "" },
  motor: { type: String, trim: true, maxlength: 160, default: "" },
  pumpBody: { type: String, trim: true, maxlength: 160, default: "" },
  rotor: { type: String, trim: true, maxlength: 160, default: "" },
  shaft: { type: String, trim: true, maxlength: 160, default: "" },
  price: { type: Number, min: 0, default: null },
  incoterms: { type: String, trim: true, maxlength: 300, default: "" },
  pakFor: { type: String, trim: true, maxlength: 300, default: "" },
  IECCode: { type: String, trim: true, maxlength: 100, default: "" },
  deliveryTime: { type: Number, min: 0, default: null },
  sentEmail: { type: Boolean, default: false },
}, { timestamps: true, optimisticConcurrency: true });

leadSchema.index({ status: 1, createdAt: -1 });
leadSchema.index({ engineer_id: 1, status: 1 });
leadSchema.index({ company: 1, status: 1 });

module.exports = mongoose.models.Lead || mongoose.model("Lead", leadSchema);
