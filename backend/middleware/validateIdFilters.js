const mongoose = require('mongoose');

// Invalid caller-supplied filters must not silently broaden a query.
const validateIdFilters = (...fields) => (req, res, next) => {
  if (fields.some((field) => req.query[field] !== undefined && !mongoose.isObjectIdOrHexString(req.query[field]))) {
    return res.status(400).json({ success: false, message: 'Invalid resource filter' });
  }
  return next();
};

module.exports = { validateIdFilters };
