const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('http');

const invoiceRoutes = require('../routes/invoiceRoutes');
const paymentRoutes = require('../routes/paymentRoutes');
const subscriptionRoutes = require('../routes/subscriptionRoutes');
const purchaseBillRoutes = require('../routes/purchaseBillRoutes');
const supplierPaymentRoutes = require('../routes/supplierPaymentRoutes');
const accountsPayableRoutes = require('../routes/accountsPayableRoutes');
const { createAuthorizeMiddleware } = require('../middleware/authorize');
const paymentController = require('../controllers/paymentController');
const { razorpayWebhook } = require('../controllers/razorpayWebhookController');
const Payment = require('../models/Payment');

const routers = [
  invoiceRoutes,
  paymentRoutes,
  subscriptionRoutes,
  purchaseBillRoutes,
  supplierPaymentRoutes,
  accountsPayableRoutes,
];

const routeFor = (router, method, path) => {
  const layer = router.stack.find((entry) => entry.route
    && entry.route.path === path
    && entry.route.methods[method]);
  assert.ok(layer, `route ${method.toUpperCase()} ${path} must exist`);
  return layer.route.stack;
};

const hasGlobalProtect = (router) => router.stack.some((entry) => !entry.route && entry.handle?.name === 'protect');
const globalRbac = (router) => router.stack.find((entry) => !entry.route && entry.handle?.rbac)?.handle.rbac;
const response = () => {
  const state = { statusCode: 200, payload: null, next: false };
  return { state, res: { status(code) { state.statusCode = code; return this; }, json(payload) { state.payload = payload; return this; } } };
};

const assertRbac = (router, method, path, moduleKey, actionKey) => {
  const stack = routeFor(router, method, path);
  const routeRbac = stack.find((entry) => entry.method === method && entry.handle.rbac)?.handle.rbac;
  assert.deepEqual(routeRbac || globalRbac(router), { moduleKey, actionKey }, `${method.toUpperCase()} ${path}`);
};

const assertRbacSequence = (router, method, path, expected) => {
  const stack = routeFor(router, method, path);
  assert.deepEqual(
    stack.filter((entry) => entry.handle.rbac).map((entry) => entry.handle.rbac),
    expected,
    `${method.toUpperCase()} ${path}`
  );
};

const invokeWithoutToken = (router, method, path) => new Promise((resolve, reject) => {
  const app = express();
  app.use('/', router);
  const server = app.listen(0, '127.0.0.1', () => {
    const request = http.request({ hostname: '127.0.0.1', port: server.address().port, path, method }, (result) => {
      result.resume();
      result.on('end', () => server.close((error) => error ? reject(error) : resolve(result.statusCode)));
    });
    request.on('error', (error) => server.close(() => reject(error)));
    request.end();
  });
});

test('every user-facing finance route authenticates and invokes RBAC before its controller', () => {
  for (const router of routers) {
    for (const layer of router.stack.filter((entry) => entry.route)) {
      const handlers = layer.route.stack;
      const routeProtect = handlers.some((entry) => entry.handle?.name === 'protect');
      const authorizationIndex = handlers.findIndex((entry) => entry.handle.rbac);
      assert.ok(hasGlobalProtect(router) || routeProtect, `${layer.route.path} lacks protect middleware`);
      assert.ok(globalRbac(router) || authorizationIndex >= 0, `${layer.route.path} lacks RBAC middleware`);
      assert.ok(globalRbac(router) || authorizationIndex < handlers.length - 1, `${layer.route.path} authorizes after its controller`);
    }
  }
});

test('actual Express finance routers reject unauthenticated requests before controllers execute', async () => {
  const cases = [
    [invoiceRoutes, 'GET', '/'],
    [paymentRoutes, 'GET', '/'],
    [paymentRoutes, 'POST', '/reservations/507f1f77bcf86cd799439011/recover'],
    [subscriptionRoutes, 'GET', '/plans'],
    [purchaseBillRoutes, 'GET', '/'],
    [supplierPaymentRoutes, 'GET', '/'],
    [accountsPayableRoutes, 'GET', '/'],
  ];
  for (const [router, method, path] of cases) {
    assert.equal(await invokeWithoutToken(router, method, path), 401, `${method} ${path}`);
  }
});

test('finance endpoint permissions map to their actual business operations', () => {
  assertRbac(invoiceRoutes, 'get', '/', 'invoices', 'view');
  assertRbac(invoiceRoutes, 'post', '/', 'invoices', 'create');
  assertRbac(invoiceRoutes, 'get', '/:id', 'invoices', 'view');
  assertRbac(invoiceRoutes, 'put', '/:id', 'invoices', 'edit');
  assertRbac(invoiceRoutes, 'delete', '/:id', 'invoices', 'delete');

  assertRbac(paymentRoutes, 'get', '/', 'customer_payments', 'view');
  assertRbac(paymentRoutes, 'post', '/razorpay/order', 'customer_payments', 'create');
  assertRbac(paymentRoutes, 'post', '/razorpay/verify', 'customer_payments', 'submit');
  assertRbac(paymentRoutes, 'post', '/:id/reconcile', 'customer_payments', 'approve');
  assertRbacSequence(paymentRoutes, 'post', '/reservations/:invoiceId/recover', [
    { moduleKey: 'customer_payments', actionKey: 'approve' },
    { moduleKey: 'invoices', actionKey: 'view' },
  ]);

  assertRbac(subscriptionRoutes, 'get', '/plans', 'customer_payments', 'view');
  assertRbac(subscriptionRoutes, 'post', '/plans', 'customer_payments', 'create');
  assertRbac(subscriptionRoutes, 'get', '/reminders', 'customer_payments', 'view');
  assertRbac(subscriptionRoutes, 'post', '/reminders/run', 'customer_payments', 'submit');
  assertRbac(subscriptionRoutes, 'get', '/', 'customer_payments', 'view');
  assertRbacSequence(subscriptionRoutes, 'post', '/purchase', [
    { moduleKey: 'customer_payments', actionKey: 'create' },
    { moduleKey: 'invoices', actionKey: 'create' },
  ]);
  assertRbacSequence(subscriptionRoutes, 'post', '/:id/renew', [
    { moduleKey: 'customer_payments', actionKey: 'create' },
    { moduleKey: 'invoices', actionKey: 'create' },
    { moduleKey: 'invoices', actionKey: 'view' },
  ]);

  assertRbac(purchaseBillRoutes, 'get', '/', 'supplier_bills', 'view');
  assertRbac(purchaseBillRoutes, 'post', '/match-preview', 'supplier_bills', 'create');
  assertRbac(purchaseBillRoutes, 'post', '/', 'supplier_bills', 'create');
  assertRbac(purchaseBillRoutes, 'get', '/:id', 'supplier_bills', 'view');
  assertRbac(purchaseBillRoutes, 'put', '/:id', 'supplier_bills', 'edit');
  assertRbac(purchaseBillRoutes, 'delete', '/:id', 'supplier_bills', 'delete');
  assertRbac(purchaseBillRoutes, 'post', '/:id/submit', 'supplier_bills', 'submit');
  assertRbac(purchaseBillRoutes, 'post', '/:id/rematch', 'supplier_bills', 'edit');
  for (const path of ['/:id/approve', '/:id/approve-exception', '/:id/reject']) {
    assertRbac(purchaseBillRoutes, 'post', path, 'supplier_bills', 'approve');
  }

  assertRbac(supplierPaymentRoutes, 'get', '/', 'supplier_payments', 'view');
  assertRbac(supplierPaymentRoutes, 'post', '/preview', 'supplier_payments', 'create');
  assertRbac(supplierPaymentRoutes, 'post', '/', 'supplier_payments', 'create');
  assertRbac(supplierPaymentRoutes, 'get', '/:id', 'supplier_payments', 'view');
  assertRbac(supplierPaymentRoutes, 'post', '/:id/reverse', 'supplier_payments', 'edit');

  for (const path of ['/', '/summary', '/aging', '/:id']) {
    assertRbac(accountsPayableRoutes, 'get', path, 'supplier_bills', 'view');
  }
});

test('central finance authorization allows exact grants and fails closed for denied or unavailable registry states', async () => {
  const allowed = response();
  await createAuthorizeMiddleware(async () => ({ allowed: true, roleKey: 'accounts_finance', registryVersion: 'rbac-workbook-v1' }))('invoices', 'create')(
    { user: { _id: 'actor' } }, allowed.res, () => { allowed.state.next = true; }
  );
  assert.equal(allowed.state.next, true);

  const denied = response();
  await createAuthorizeMiddleware(async () => ({ allowed: false, status: 403 }))('invoices', 'create')(
    { user: { _id: 'actor' } }, denied.res, () => {}
  );
  assert.equal(denied.state.statusCode, 403);

  const unavailable = response();
  await createAuthorizeMiddleware(async () => ({ allowed: false, status: 503 }))('invoices', 'create')(
    { user: { _id: 'actor' } }, unavailable.res, () => {}
  );
  assert.equal(unavailable.state.statusCode, 503);
});

test('client-supplied payment success cannot bypass Razorpay signature verification', async () => {
  const originalSecret = process.env.RAZORPAY_KEY_SECRET;
  const originalFindOne = Payment.findOne;
  const originalUpdateOne = Payment.updateOne;
  let update;
  process.env.RAZORPAY_KEY_SECRET = 'finance-authorize-test-secret';
  Payment.findOne = async () => ({ _id: 'payment-record', status: 'Created' });
  Payment.updateOne = async (...args) => { update = args; return { modifiedCount: 1 }; };
  try {
    const result = response();
    await paymentController.verifyRazorpayPayment({
      body: {
        razorpay_order_id: 'order_finance_test',
        razorpay_payment_id: 'payment_finance_test',
        razorpay_signature: '0'.repeat(64),
        status: 'Paid',
        paymentStatus: 'Paid',
      },
    }, result.res);
    assert.equal(result.state.statusCode, 401);
    assert.equal(update[0]._id, 'payment-record');
    assert.deepEqual(update[1].$set, { lastVerificationError: 'Invalid signature' });
  } finally {
    Payment.findOne = originalFindOne;
    Payment.updateOne = originalUpdateOne;
    if (originalSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = originalSecret;
  }
});

test('Razorpay webhook remains provider-authenticated rather than session-authenticated', async () => {
  const originalSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = 'finance-webhook-test-secret';
  try {
    const result = response();
    await razorpayWebhook({ body: Buffer.from('{"event":"payment.captured"}'), get: () => '0'.repeat(64) }, result.res);
    assert.equal(result.state.statusCode, 401);
    assert.equal(result.state.payload.message, 'Invalid webhook signature');
  } finally {
    if (originalSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = originalSecret;
  }
});
require('./helpers/mockEmptyPermissionConfiguration');
