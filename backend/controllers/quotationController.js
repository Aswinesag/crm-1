// Placeholder quotation controller
const sendQuotationEmail = async (req, res) => {
  try {
    res.status(501).json({ success: false, message: 'This quotation endpoint is not implemented; use the lead quotation workflow' });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { sendQuotationEmail };
