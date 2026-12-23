const multer = require('multer');

const errorHandler = (err, _req, res, _next) => {
  // Only fixed, recognized client-error messages are safe to return.
  if (err instanceof multer.MulterError) return res.status(400).json({ success: false, message: 'Invalid file upload' });
  if (err.message === 'Only JPG/PNG images allowed') return res.status(400).json({ success: false, message: 'Only JPG/PNG images allowed' });
  console.error('Unhandled request error');
  return res.status(500).json({ success: false, message: 'Server Error' });
};

module.exports = { errorHandler };
