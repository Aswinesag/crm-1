const express = require('express');
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/authorize');
const { createTicket, getTicketCount, getAllTickets, getTicket, updateTicketStatus, addTicketComment, getTicketAgents, assignTicket } = require('../controllers/ticketController');
const multer = require('multer');
const attachments = require('../controllers/ticketAttachmentController');
const parseAttachment = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0, parts: 2 } }).single('file');
const parseFile = (req, res, next) => parseAttachment(req, res, (error) => error ? res.status(400).json({ success: false, message: 'Invalid attachment or size exceeds 5 MB' }) : next());

const router = express.Router();
router.use(protect);
router.post('/', authorize('ticket_support', 'create'), createTicket);
router.get('/count', authorize('ticket_support', 'view'), getTicketCount);
router.get('/agents', authorize('ticket_support', 'view'), authorize('ticket_support', 'assign'), getTicketAgents);
router.get('/', authorize('ticket_support', 'view'), getAllTickets);
router.get('/:id/attachments', authorize('ticket_support', 'view'), attachments.checkParent, attachments.list);
router.get('/:id/attachments/:attachmentId', authorize('ticket_support', 'view'), attachments.checkParent, attachments.download);
router.post('/:id/attachments', authorize('ticket_support', 'view'), authorize('ticket_support', 'edit'), attachments.checkParent, parseFile, attachments.upload);
router.delete('/:id/attachments/:attachmentId', authorize('ticket_support', 'view'), authorize('ticket_support', 'delete'), attachments.checkParent, attachments.remove);
router.get('/:id', authorize('ticket_support', 'view'), getTicket);
router.post('/:id/comments', authorize('ticket_support', 'view'), authorize('ticket_support', 'edit'), addTicketComment);
router.put('/:id/assignment', authorize('ticket_support', 'view'), authorize('ticket_support', 'assign'), assignTicket);
router.put('/:id', authorize('ticket_support', 'edit'), updateTicketStatus);

module.exports = router;
