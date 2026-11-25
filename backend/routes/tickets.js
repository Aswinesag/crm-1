const express = require('express');
const { protect, restrictTo } = require('../middleware/auth');
const { createTicket, getTicketCount, getAllTickets, updateTicketStatus } = require('../controllers/ticketController');

const router = express.Router();
router.use(protect);
router.post('/', createTicket);
router.get('/count', getTicketCount);
router.get('/', getAllTickets);
router.put('/:id', restrictTo('Super Admin', 'Admin'), updateTicketStatus);

module.exports = router;
