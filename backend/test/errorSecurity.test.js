const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const multer = require('multer');
const { errorHandler } = require('../middleware/errorHandler');
const Vendor = require('../models/Vendor');
const Lead = require('../models/Lead');
const vendorController = require('../controllers/vendor/vendorController');
const leadController = require('../controllers/leadController');
const procurementController = require('../controllers/procurementController');
const quotationController = require('../controllers/quotationController');

const response = () => {
  const result = { statusCode: 200, body: null };
  return { result, res: { status(code) { result.statusCode = code; return this; }, json(value) { result.body = value; return this; } } };
};

test('global error middleware does not expose unexpected internals', async () => {
  const app = express();
  app.get('/failure', () => { throw Error('SECRET database hostname and stack'); });
  app.get('/upload', () => { throw new multer.MulterError('LIMIT_FILE_SIZE'); });
  app.use(errorHandler);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    for (const [route, status] of [['/failure', 500], ['/upload', 400]]) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${route}`);
      assert.equal(res.status, status); assert.doesNotMatch(await res.text(), /SECRET|hostname|stack|MulterError/i);
    }
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test('lead and vendor handlers do not return unexpected database or provider messages', async () => {
  const originals = { create: Vendor.create, find: Lead.findOne };
  Vendor.create = async () => { throw Error('SECRET internal database'); };
  Lead.findOne = async () => { throw Error('SECRET provider credential'); };
  try {
    const vendor = response(); await vendorController.createVendor({ body: { vendorCode: 'V', vendorName: 'Test' } }, vendor.res);
    assert.equal(vendor.result.statusCode, 400); assert.doesNotMatch(JSON.stringify(vendor.result.body), /SECRET/);
    const lead = response(); await leadController.sendQuotation({ params: { id: '1' }, user: {} }, lead.res);
    assert.equal(lead.result.statusCode, 503); assert.doesNotMatch(JSON.stringify(lead.result.body), /SECRET/);
  } finally { Vendor.create = originals.create; Lead.findOne = originals.find; }
});

test('legacy unimplemented procurement and quotation endpoints do not claim success', async () => {
  for (const handler of [procurementController.getAllPR, procurementController.approvePR, quotationController.sendQuotationEmail]) {
    const result = response(); await handler({}, result.res);
    assert.equal(result.result.statusCode, 501); assert.equal(result.result.body.success, false);
  }
});
