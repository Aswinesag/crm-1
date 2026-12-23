const express = require("express");
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/authorize');

const router = express.Router();

const {
  sendQuotationEmail,
} = require("../controllers/quotationController");

router.use(protect);

router.get("/", authorize('quotations', 'view'), async (req, res) => {
  res.json({
    success: true,
    message: "Quotation Route Working",
  });
});

router.post("/sendQuotation/:id", authorize('quotations', 'submit'), sendQuotationEmail);

module.exports = router;
