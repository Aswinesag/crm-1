// Historical files under /uploads have no trusted file-to-resource mapping.
// A guessed filename, bearer token or role is not evidence of ownership.
// Keep them unavailable until an authorized metadata-backed retrieval flow is
// implemented; do not infer or backfill ownership from filenames.
module.exports = function unownedUploads(_req, res) {
  res.set('Cache-Control', 'no-store');
  return res.status(404).json({ success: false, message: 'Attachment not found' });
};
