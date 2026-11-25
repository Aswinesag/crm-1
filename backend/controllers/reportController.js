const mongoose = require('mongoose');
const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');
const Lead = require('../models/Lead');
const User = require('../models/User');

const validReportTypes = new Set(['overall', 'leads-only', 'analysis-only']);
const validUserTypes = new Set(['all', 'coordinator', 'engineer']);
const escapeRegex = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const getReportData = async (input = {}) => {
  const reportType = validReportTypes.has(input.reportType) ? input.reportType : 'overall';
  const userType = validUserTypes.has(input.userType) ? input.userType : 'all';
  const query = { status: { $ne: 'deleted' } };
  if (input.dateFrom || input.dateTo) {
    query.createdAt = {};
    if (input.dateFrom) { const from = new Date(input.dateFrom); if (Number.isNaN(from.getTime())) throw new Error('Invalid from date'); from.setHours(0, 0, 0, 0); query.createdAt.$gte = from; }
    if (input.dateTo) { const to = new Date(input.dateTo); if (Number.isNaN(to.getTime())) throw new Error('Invalid to date'); to.setHours(23, 59, 59, 999); query.createdAt.$lte = to; }
  }
  if (String(input.searchTerm || '').trim()) {
    const expression = new RegExp(escapeRegex(input.searchTerm.trim()), 'i');
    query.$or = [{ name: expression }, { company: expression }, { email: expression }];
  }
  const userQuery = { userDeleted: { $ne: true }, role: { $in: userType === 'all' ? ['Coordinator', 'Engineer'] : [userType === 'coordinator' ? 'Coordinator' : 'Engineer'] } };
  if (input.selectedUser && input.selectedUser !== 'all') {
    if (!mongoose.isValidObjectId(input.selectedUser)) throw new Error('Invalid selected user');
    userQuery._id = input.selectedUser;
  }
  const users = await User.find(userQuery).select('name role').lean();
  if (input.selectedUser && input.selectedUser !== 'all') {
    const selected = users[0];
    if (!selected) throw new Error('Selected user was not found');
    query.$and = [{ $or: [{ coordinator_id: selected._id }, { engineer_id: selected._id }, { createdBy: selected.name }, { assignedTo: selected.name }] }];
  } else if (userType !== 'all') {
    const names = users.map((user) => user.name); const ids = users.map((user) => user._id);
    query.$and = [{ $or: [{ coordinator_id: { $in: ids } }, { engineer_id: { $in: ids } }, { createdBy: { $in: names } }, { assignedTo: { $in: names } }] }];
  }
  const sort = input.sortBy === 'date' ? { createdAt: -1 } : { name: 1 };
  const leads = await Lead.find(query).sort(sort).lean();
  const summary = {
    totalLeads: leads.length,
    converted: leads.filter((lead) => lead.status === 'Converted').length,
    inProgress: leads.filter((lead) => !['Converted', 'Lost', 'deleted'].includes(lead.status)).length,
    failed: leads.filter((lead) => lead.status === 'Lost').length,
  };
  const performanceData = users.map((user) => {
    const owned = leads.filter((lead) => user.role === 'Coordinator'
      ? String(lead.coordinator_id || '') === String(user._id) || lead.createdBy === user.name
      : String(lead.engineer_id || '') === String(user._id) || lead.assignedTo === user.name);
    const converted = owned.filter((lead) => lead.status === 'Converted').length;
    const failed = owned.filter((lead) => lead.status === 'Lost').length;
    const inProgress = owned.length - converted - failed;
    return { name: user.name, role: user.role, totalLeads: owned.length, converted, inProgress, failed, conversionRate: owned.length ? Math.round((converted / owned.length) * 100) : 0 };
  });
  if (input.sortBy === 'performance' || input.sortBy === 'conversion_rate') performanceData.sort((a, b) => b.conversionRate - a.conversionRate || b.totalLeads - a.totalLeads);
  if (input.sortBy === 'leads_count') performanceData.sort((a, b) => b.totalLeads - a.totalLeads);
  return { reportType, dateRange: { from: input.dateFrom || null, to: input.dateTo || null }, summary, performanceData, individualLeads: leads };
};

const responseData = (report) => ({
  reportType: report.reportType, dateRange: report.dateRange, summary: report.summary,
  ...(report.reportType !== 'leads-only' && { performanceData: report.performanceData }),
  ...(report.reportType !== 'analysis-only' && { individualLeads: report.individualLeads }),
});

const getReportPreview = async (req, res) => {
  try { res.json({ success: true, data: responseData(await getReportData(req.body)) }); }
  catch (error) { res.status(400).json({ success: false, message: error.message || 'Unable to generate report preview' }); }
};

const generatePDFReport = async (req, res) => {
  try {
    const report = await getReportData(req.body); const doc = new PDFDocument({ margin: 42, size: 'A4' });
    res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="crm-${report.reportType}-report.pdf"`); doc.pipe(res);
    doc.fontSize(20).fillColor('#c2410c').text('CRM Performance Report').moveDown(0.35);
    doc.fontSize(10).fillColor('#374151').text(`Period: ${report.dateRange.from || 'All time'} to ${report.dateRange.to || 'Present'}`).text(`Generated: ${new Date().toLocaleString('en-IN')}`).moveDown();
    doc.fontSize(14).fillColor('#111827').text('Summary'); doc.fontSize(10).fillColor('#374151').text(`Total leads: ${report.summary.totalLeads}    Converted: ${report.summary.converted}    In progress: ${report.summary.inProgress}    Lost: ${report.summary.failed}`).moveDown();
    if (report.reportType !== 'leads-only') {
      doc.fontSize(14).fillColor('#111827').text('Performance'); doc.fontSize(9).fillColor('#374151');
      report.performanceData.forEach((row) => doc.text(`${row.name} (${row.role}) — Leads ${row.totalLeads}, Converted ${row.converted}, In progress ${row.inProgress}, Lost ${row.failed}, Conversion ${row.conversionRate}%`)); doc.moveDown();
    }
    if (report.reportType !== 'analysis-only') {
      doc.addPage().fontSize(14).fillColor('#111827').text('Leads'); doc.fontSize(8).fillColor('#374151');
      report.individualLeads.forEach((lead) => doc.text(`${lead.name} | ${lead.company} | ${lead.email} | ${lead.status} | ${lead.priority} | ${lead.assignedTo || 'Unassigned'} | ${new Date(lead.createdAt).toLocaleDateString('en-IN')}`));
    }
    doc.end();
  } catch (error) { if (!res.headersSent) res.status(400).json({ success: false, message: error.message || 'Unable to generate PDF report' }); }
};

const generateExcelReport = async (req, res) => {
  try {
    const report = await getReportData(req.body); const workbook = new ExcelJS.Workbook(); workbook.creator = 'CRM';
    const summary = workbook.addWorksheet('Summary'); summary.addRows([['CRM PERFORMANCE REPORT'], [`Period: ${report.dateRange.from || 'All time'} to ${report.dateRange.to || 'Present'}`], [], ['Metric', 'Count'], ['Total Leads', report.summary.totalLeads], ['Converted', report.summary.converted], ['In Progress', report.summary.inProgress], ['Lost', report.summary.failed]]); summary.getRow(1).font = { bold: true, size: 16 }; summary.getRow(4).font = { bold: true };
    if (report.reportType !== 'leads-only') { const sheet = workbook.addWorksheet('Performance'); sheet.columns = [{ header: 'Name', key: 'name', width: 24 }, { header: 'Role', key: 'role', width: 16 }, { header: 'Total Leads', key: 'totalLeads', width: 14 }, { header: 'Converted', key: 'converted', width: 14 }, { header: 'In Progress', key: 'inProgress', width: 14 }, { header: 'Lost', key: 'failed', width: 12 }, { header: 'Conversion Rate (%)', key: 'conversionRate', width: 22 }]; sheet.getRow(1).font = { bold: true }; sheet.addRows(report.performanceData); }
    if (report.reportType !== 'analysis-only') { const sheet = workbook.addWorksheet('Leads'); sheet.columns = [{ header: 'Name', key: 'name', width: 24 }, { header: 'Email', key: 'email', width: 30 }, { header: 'Phone', key: 'phone', width: 18 }, { header: 'Company', key: 'company', width: 24 }, { header: 'Status', key: 'status', width: 20 }, { header: 'Priority', key: 'priority', width: 14 }, { header: 'Source', key: 'source', width: 18 }, { header: 'Assigned To', key: 'assignedTo', width: 22 }, { header: 'Created', key: 'createdAt', width: 18 }]; sheet.getRow(1).font = { bold: true }; report.individualLeads.forEach((lead) => sheet.addRow({ ...lead, createdAt: new Date(lead.createdAt).toLocaleDateString('en-IN') })); }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="crm-${report.reportType}-report.xlsx"`); await workbook.xlsx.write(res); res.end();
  } catch (error) { if (!res.headersSent) res.status(400).json({ success: false, message: error.message || 'Unable to generate Excel report' }); }
};

module.exports = { getReportPreview, generatePDFReport, generateExcelReport };
