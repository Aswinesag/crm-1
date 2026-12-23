// The quotation editor uses these Lead fields. Keep one list for JSON writes
// and spreadsheet imports so technical offer fields cannot bypass the gate.
const quotationFields = new Set([
  'selectedCompany', 'quoteMessage', 'quotationId', 'quoteDate', 'quoteSenderName', 'quoteSenderNumber', 'quoteSenderEmail',
  'quotePumpName', 'quoteAddress', 'quoteBranchName', 'partnerLogo', 'partnerName',
  'tag', 'qty', 'application', 'liquid', 'flowm', 'headm', 'density', 'suctionPR', 'duty',
  'make', 'pumpModel', 'pumpSize', 'capacity', 'dischargePressure', 'reliefValue',
  'reliefValueSetPressure', 'shaftSeal', 'Bearing', 'operatingTem', 'designTem', 'hydrotestTem',
  'mounting', 'drive', 'BKWDutyPoint', 'BKWRVSetPressure', 'motor', 'pumpBody', 'rotor', 'shaft',
  'price', 'incoterms', 'pakFor', 'IECCode', 'deliveryTime',
]);

const hasQuotationContent = (body, { includeEmpty = true } = {}) => {
  if (['Quotation', 'Quotation Sent'].includes(String(body?.status || '').trim())) return true;
  return Object.keys(body || {}).some((key) => quotationFields.has(key)
    && (includeEmpty || (body[key] !== null && body[key] !== undefined && String(body[key]).trim() !== '')));
};

// sentEmail is server-owned and is not accepted by the Lead write payload.
const privateQuotationFields = new Set([...quotationFields, 'sentEmail']);
const quotationReadProjection = Object.freeze(Object.fromEntries([...privateQuotationFields].map((field) => [field, 0])));
const visibleLead = (lead, canViewQuotation) => {
  if (!lead || canViewQuotation === true) return lead;
  const result = typeof lead.toObject === 'function' ? lead.toObject() : { ...lead };
  for (const field of privateQuotationFields) delete result[field];
  return result;
};

module.exports = { quotationFields, hasQuotationContent, quotationReadProjection, visibleLead };
