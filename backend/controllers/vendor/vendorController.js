const Vendor = require('../../models/Vendor');
const AccountsPayable = require('../../models/AccountsPayable');
const SupplierPayment = require('../../models/SupplierPayment');

const escapeRegex = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const editableFields = ['vendorCode', 'vendorName', 'contactPerson', 'email', 'phone', 'alternatePhone', 'gstNumber', 'addressLine1', 'addressLine2', 'city', 'state', 'country', 'postalCode', 'paymentTerms', 'status', 'notes'];
const cleanPayload = (body) => Object.fromEntries(editableFields.filter((key) => body[key] !== undefined).map((key) => [key, typeof body[key] === 'string' ? body[key].trim() : body[key]]));

const createVendor = async (req, res) => {
  try {
    const payload = cleanPayload(req.body);
    if (!payload.vendorCode || !payload.vendorName) return res.status(400).json({ success: false, message: 'Vendor code and vendor name are required' });
    const vendor = await Vendor.create(payload);
    res.status(201).json({ success: true, message: 'Vendor created successfully', data: vendor });
  } catch (error) { res.status(error.code === 11000 ? 409 : 400).json({ success: false, message: error.code === 11000 ? 'Vendor code, email, or GSTIN already exists' : 'Unable to create vendor' }); }
};

const getAllVendors = async (req, res) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.city) filter.city = new RegExp(`^${escapeRegex(req.query.city)}$`, 'i');
    if (req.query.search) filter.$or = ['vendorCode', 'vendorName', 'contactPerson', 'email'].map((field) => ({ [field]: new RegExp(escapeRegex(req.query.search), 'i') }));
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const total = await Vendor.countDocuments(filter);
    const data = await Vendor.find(filter).sort('-createdAt').skip((page - 1) * limit).limit(limit);
    res.json({ success: true, total, page, pages: Math.ceil(total / limit), limit, count: data.length, data });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to load vendors' }); }
};

const getVendorById = async (req, res) => {
  try {
    const vendor = await Vendor.findById(req.params.id);
    if (!vendor) return res.status(404).json({ success: false, message: 'Vendor not found' });
    res.json({ success: true, data: vendor });
  } catch (_) { res.status(400).json({ success: false, message: 'Invalid vendor id' }); }
};

const updateVendor = async (req, res) => {
  try {
    const vendor = await Vendor.findByIdAndUpdate(req.params.id, cleanPayload(req.body), { new: true, runValidators: true });
    if (!vendor) return res.status(404).json({ success: false, message: 'Vendor not found' });
    res.json({ success: true, message: 'Vendor updated successfully', data: vendor });
  } catch (error) { res.status(error.code === 11000 ? 409 : 400).json({ success: false, message: error.code === 11000 ? 'Vendor code, email, or GSTIN already exists' : 'Unable to update vendor' }); }
};

const deleteVendor = async (req, res) => {
  try {
    const vendor = await Vendor.findById(req.params.id);
    if (!vendor) return res.status(404).json({ success: false, message: 'Vendor not found' });
    if (await AccountsPayable.exists({ supplier: vendor._id }) || await SupplierPayment.exists({ supplier: vendor._id })) return res.status(409).json({ success: false, message: 'Vendor cannot be deleted because Accounts Payable or Supplier Payment history depends on it; deactivate the vendor instead' });
    await vendor.deleteOne();
    res.json({ success: true, message: 'Vendor deleted successfully' });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to delete vendor' }); }
};

// Material assignment belongs to the deliberately retired legacy Material design.
const assignMaterialsToVendor = async (_req, res) => res.status(410).json({ success: false, message: 'Vendor material assignment is deprecated; use current procurement item selection.' });

module.exports = { createVendor, getAllVendors, getVendorById, updateVendor, deleteVendor, assignMaterialsToVendor };
