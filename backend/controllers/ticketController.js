const Ticket = require('../models/Ticket');
const sendEmail = require('../utils/sendEmail');

const createTicket = async (req, res) => {
  try {
    const { title, description, category, image } = req.body;
    if (![title, description, category].every((value) => String(value || '').trim())) return res.status(400).json({ success: false, message: 'Title, description, and category are required' });
    const ticket = await Ticket.create({ user: req.user._id, title: title.trim(), description: description.trim(), category: category.trim(), image: String(image || '').trim() });
    if (process.env.ADMIN_EMAIL) {
      try { await sendEmail({ to: process.env.ADMIN_EMAIL, subject: `New support ticket: ${ticket.title}`, text: `Raised by: ${req.user.name} (${req.user.email})\nCategory: ${ticket.category}\n\n${ticket.description}` }); }
      catch (error) { console.error('Ticket notification could not be sent:', error.message); }
    }
    res.status(201).json({ success: true, message: 'Ticket created successfully', ticket });
  } catch (error) { res.status(400).json({ success: false, message: error.message || 'Unable to create ticket' }); }
};

const getTicketCount = async (req, res) => {
  try { res.json({ success: true, count: await Ticket.countDocuments({ user: req.user._id }) }); }
  catch (_) { res.status(500).json({ success: false, message: 'Unable to fetch ticket count' }); }
};

const getAllTickets = async (req, res) => {
  try {
    const query = ['Super Admin', 'Admin'].includes(req.user.role) ? {} : { user: req.user._id };
    const tickets = await Ticket.find(query).populate('user', 'name email').sort('-createdAt');
    res.json({ success: true, tickets, data: tickets });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to load tickets' }); }
};

const updateTicketStatus = async (req, res) => {
  try {
    const { status } = req.body;
    if (!['active', 'pending', 'closed'].includes(status)) return res.status(400).json({ success: false, message: 'Invalid ticket status' });
    const ticket = await Ticket.findByIdAndUpdate(req.params.id, { status }, { new: true, runValidators: true }).populate('user', 'name email');
    if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found' });
    res.json({ success: true, ticket, data: ticket });
  } catch (_) { res.status(500).json({ success: false, message: 'Unable to update ticket' }); }
};

module.exports = { createTicket, getTicketCount, getAllTickets, updateTicketStatus };
