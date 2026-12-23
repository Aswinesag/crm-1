const express = require('express');
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/authorize');
const { createConditionalAuthorize } = require('../middleware/authorizeWorkflow');
const { hasQuotationContent } = require('../utils/leadQuotationFields');
const { resolvePermission } = require('../services/authorizationService');
const { getLeads, createLead, updateLead, deleteLead, addNote , getEngineersWithTaskCount, getdeletedLeads, sendQuotation , updateAssignedTo, uploadLeads, getCompanyDetail } = require('../controllers/leadController');
const router = express.Router();
const fileUpload = require('express-fileupload')
const uploadOpts = {
  useTempFiles: true,
  tempFileDir: '/tmp/'
}

const { updateDelivery } = require('../controllers/leadController');
// const upload = require('../middleware/multer');

// Protect all routes
router.use(protect);

const quotationEdit = createConditionalAuthorize()(
  'quotations',
  'edit',
  (req) => hasQuotationContent(req.body)
);
const quotationCreate = createConditionalAuthorize()('quotations', 'create', (req) => hasQuotationContent(req.body, { includeEmpty: false }));
const assignmentOnCreate = createConditionalAuthorize()('leads', 'assign', (req) => Boolean(req.body?.engineer_id));
// Lead records embed quotation fields. A Lead action does not grant access to
// those fields; check the current effective decision before any response/write.
const quotationDisclosure = async (req, res, next) => {
  try {
    const decision = await resolvePermission({ user: req.user, moduleKey: 'quotations', actionKey: 'view' });
    if (decision.status === 503 || decision.status === 401) return res.status(decision.status).json({ success: false, message: decision.status === 503 ? 'Authorization service unavailable' : 'Authentication required' });
    req.canViewQuotation = decision.allowed === true;
    return next();
  } catch (_) { return res.status(503).json({ success: false, message: 'Authorization service unavailable' }); }
};

// GET /api/leads - Get leads based on role
router.get('/', authorize('leads', 'view'), quotationDisclosure, getLeads);

router.post('/upload-Leads', authorize('leads', 'create'), quotationDisclosure, fileUpload(uploadOpts), uploadLeads)

// POST /api/leads - Create lead (Super Admin, Admin, Coordinator only)
router.post('/', authorize('leads', 'create'), quotationCreate, assignmentOnCreate, quotationDisclosure, createLead);

// PUT /api/leads/:id - Update lead
router.put('/:id', authorize('leads', 'edit'), quotationEdit, quotationDisclosure, updateLead);

router.put('/:id/delivery', authorize('leads', 'edit'), updateDelivery);

// DELETE /api/leads/:id - Delete lead (Super Admin, Admin only)
router.delete('/:id', authorize('leads', 'delete'), deleteLead);

// POST /api/leads/:id/notes - Add note to lead
router.post('/:id/notes', authorize('leads', 'edit'), quotationDisclosure, addNote);

//get engineer data with tasks
router.get('/engineers-with-task-count', authorize('leads', 'view'), getEngineersWithTaskCount);

router.get('/deleted-leads', authorize('leads', 'view'), quotationDisclosure, getdeletedLeads);

router.post('/send-quotation/:id', authorize('leads', 'edit'), authorize('quotations', 'submit'), quotationDisclosure, sendQuotation)

router.put('/update-assigned-to/:id', authorize('leads', 'assign'), quotationDisclosure, updateAssignedTo);

router.get('/company/:company', authorize('leads', 'view'), quotationDisclosure, getCompanyDetail)

module.exports = router;
