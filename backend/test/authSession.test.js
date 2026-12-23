const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'auth-session-test-secret';

const User = require('../models/User');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const SuperAdminGuard = require('../models/SuperAdminGuard');
const { protect } = require('../middleware/auth');
const authController = require('../controllers/authController');
const userController = require('../controllers/userController');
const { AuthConfigurationError, issueSessionToken, verifySessionToken } = require('../utils/authSession');

const userId = '507f1f77bcf86cd799439011';
const registryFixture = { ...buildRegistryFromWorkbook(), active: true };
// No DB access: role and registry reads are explicitly stubbed for this file.
let registryAvailable = true, roleActive = true;
test.before(() => {
  PermissionRegistry.findOne = async () => registryAvailable ? registryFixture : null;
  Role.findOne = async ({ key }) => ({ ...registryFixture.roles.find((role) => role.key === key), active: roleActive, registryVersion: registryFixture.version, sourceChecksum: registryFixture.source.checksum });
});

const makeResponse = () => {
  const state = { statusCode: 200, payload: null };
  return {
    state,
    res: {
      status(code) { state.statusCode = code; return this; },
      json(payload) { state.payload = payload; return this; },
    },
  };
};

const mockUserAdministrationTransaction = () => {
  const originalStartSession = mongoose.startSession;
  const originalGuardUpdateOne = SuperAdminGuard.updateOne;
  mongoose.startSession = async () => ({
    withTransaction: async (callback) => callback(),
    endSession: async () => {},
  });
  SuperAdminGuard.updateOne = async () => ({ matchedCount: 1 });
  return () => {
    mongoose.startSession = originalStartSession;
    SuperAdminGuard.updateOne = originalGuardUpdateOne;
  };
};

const activeUser = (overrides = {}) => ({
  _id: userId,
  role: 'Admin',
  userDeleted: false,
  isWork: true,
  sessionVersion: 0,
  ...overrides,
});

const withFindById = async (user, run) => {
  const original = User.findById;
  User.findById = () => ({ select: async () => user });
  try { return await run(); } finally { User.findById = original; }
};

const invokeProtect = async ({ token, user }) => withFindById(user, async () => {
  const { state, res } = makeResponse();
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {} };
  let nextCalled = false;
  await protect(req, res, () => { nextCalled = true; });
  return { state, req, nextCalled };
});

test('protect accepts a valid current session for an active user', async () => {
  const user = activeUser({ sessionVersion: 4 });
  const result = await invokeProtect({ token: issueSessionToken(user), user });
  assert.equal(result.nextCalled, true);
  assert.equal(result.req.user, user);
  assert.equal(result.req.auth.sessionVersion, 4);
});

test('protect rejects missing, malformed, invalid-signature and expired tokens', async () => {
  for (const token of [
    undefined,
    'not-a-jwt',
    jwt.sign({ id: userId, sv: 0 }, 'another-secret', { expiresIn: '1h' }),
    jwt.sign({ id: userId, sv: 0 }, process.env.JWT_SECRET, { expiresIn: -1 }),
  ]) {
    const result = await invokeProtect({ token, user: activeUser() });
    assert.equal(result.nextCalled, false);
    assert.equal(result.state.statusCode, 401);
  }
});

test('protect rejects nonexistent, deleted, inactive and stale-session users', async () => {
  const token = issueSessionToken(activeUser({ sessionVersion: 1 }));
  for (const user of [undefined, activeUser({ userDeleted: true }), activeUser({ isWork: false }), activeUser({ sessionVersion: 2 })]) {
    const result = await invokeProtect({ token, user });
    assert.equal(result.nextCalled, false);
    assert.equal(result.state.statusCode, 401);
  }
});

test('protect rejects inactive registry roles and fails closed when registry is unavailable', async () => {
  const user = activeUser(); const token = issueSessionToken(user);
  try {
    roleActive = false; assert.equal((await invokeProtect({ token, user })).state.statusCode, 403);
    roleActive = true; registryAvailable = false; assert.equal((await invokeProtect({ token, user })).state.statusCode, 503);
  } finally { roleActive = true; registryAvailable = true; }
});

test('protect fails closed without leaking database errors when user lookup fails', async () => {
  const original = User.findById;
  User.findById = () => ({ select: async () => { throw new Error('private database detail'); } });
  try {
    const { state, res } = makeResponse();
    await protect({ headers: { authorization: `Bearer ${issueSessionToken(activeUser())}` } }, res, () => assert.fail('must not continue'));
    assert.equal(state.statusCode, 503);
    assert.deepEqual(state.payload, { message: 'Authentication service unavailable' });
  } finally { User.findById = original; }
});

test('legacy version-zero tokens remain valid until an account-security change', async () => {
  const legacyToken = jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const result = await invokeProtect({ token: legacyToken, user: activeUser() });
  assert.equal(result.nextCalled, true);
  assert.deepEqual(verifySessionToken(legacyToken), { userId, sessionVersion: 0 });
});

test('token issuance fails safely when the JWT secret is not configured', () => {
  const configuredSecret = process.env.JWT_SECRET;
  delete process.env.JWT_SECRET;
  try {
    assert.throws(() => issueSessionToken(activeUser()), AuthConfigurationError);
  } finally {
    process.env.JWT_SECRET = configuredSecret;
  }
});

test('login issues a versioned token without changing its response contract', async () => {
  const user = activeUser({
    name: 'Active User', email: 'active@example.com', avatar: '', phoneNum: '1234567890', location: '', active: 'Offline', sessionVersion: 3,
    verifyPassword: async () => true,
    save: async () => {},
  });
  const original = User.findOne;
  User.findOne = () => ({ select: async () => user });
  try {
    const { state, res } = makeResponse();
    await authController.login({ body: { email: user.email, password: 'password' } }, res);
    assert.equal(state.statusCode, 200);
    assert.equal(state.payload.success, true);
    assert.deepEqual(verifySessionToken(state.payload.token), { userId, sessionVersion: 3 });
    assert.equal(state.payload.data.role, 'Admin');
  } finally {
    User.findOne = original;
  }
});

test('login and me preserve stored legacy or canonical representations; unsupported roles fail closed', async () => {
  const original = User.findOne;
  try {
    for (const role of ['Admin', 'admin', 'Super Admin', 'super_admin', 'Coordinator', 'coordinator', 'Engineer', 'engineer']) {
      const user = activeUser({ role, email: 'role@example.test', verifyPassword: async () => true, save: async () => {} });
      User.findOne = () => ({ select: async () => user });
      const login = makeResponse(); await authController.login({ body: { email: user.email, password: 'password' } }, login.res);
      assert.equal(login.state.statusCode, 200); assert.equal(login.state.payload.data.role, role);
      const me = makeResponse(); await authController.getMe({ user }, me.res); assert.equal(me.state.payload.data.role, role);
      const protectedResult = await invokeProtect({ token: login.state.payload.token, user }); assert.equal(protectedResult.nextCalled, true);
    }
    const unsupported = activeUser({ role: 'unknown_role', email: 'unsupported@example.test', verifyPassword: async () => true, save: async () => assert.fail('must not save') });
    User.findOne = () => ({ select: async () => unsupported });
    const denied = makeResponse(); await authController.login({ body: { email: unsupported.email, password: 'password' } }, denied.res);
    assert.equal(denied.state.statusCode, 401);
  } finally { User.findOne = original; }
});

test('password reset increments sessionVersion and keeps the established response', async () => {
  const rawToken = 'reset-token';
  const user = activeUser({
    sessionVersion: 6,
    resetPasswordTokenHash: 'hash',
    resetPasswordExpiresAt: new Date(Date.now() + 60_000),
    save: async () => {},
  });
  const original = User.findOne;
  User.findOne = () => ({ select: async () => user });
  try {
    const { state, res } = makeResponse();
    await authController.resetPassword({ body: { password: 'new-password' }, params: { id: userId, token: rawToken } }, res);
    assert.equal(state.statusCode, 200);
    assert.match(state.payload.message, /Password reset successful/);
    assert.equal(user.sessionVersion, 7);
    assert.equal(user.resetPasswordTokenHash, undefined);
  } finally {
    User.findOne = original;
  }
});

test('authenticated logout invalidates the current session version', async () => {
  const original = User.updateOne;
  let update;
  User.updateOne = async (_filter, operation) => { update = operation; return { modifiedCount: 1 }; };
  try {
    const { state, res } = makeResponse();
    await authController.logout({ user: activeUser() }, res);
    assert.equal(state.statusCode, 200);
    assert.deepEqual(update, { $inc: { sessionVersion: 1 } });
  } finally {
    User.updateOne = original;
  }
});

test('role or active-state changes invalidate prior user sessions', async () => {
  const user = activeUser({ sessionVersion: 2, save: async () => {} });
  const original = User.findById;
  const restoreTransaction = mockUserAdministrationTransaction();
  User.findById = async () => user;
  try {
    const { state, res } = makeResponse();
    await userController.updateUser({
      params: { id: userId },
      user: activeUser({ _id: '507f1f77bcf86cd799439012' }),
      authorization: { roleKey: 'admin' },
      roleAssignmentAuthorization: { actorRoleKey: 'admin', targetRoleKey: 'engineer' },
      body: { role: 'Engineer', isWork: false },
    }, res);
    assert.equal(state.statusCode, 200);
    assert.equal(user.role, 'Engineer');
    assert.equal(user.isWork, false);
    assert.equal(user.sessionVersion, 3);
  } finally {
    User.findById = original;
    restoreTransaction();
  }
});

test('user deletion invalidates prior user sessions', async () => {
  const user = activeUser({ sessionVersion: 8, save: async () => {} });
  const original = User.findById;
  const restoreTransaction = mockUserAdministrationTransaction();
  User.findById = async () => user;
  try {
    const { state, res } = makeResponse();
    await userController.deleteUser({ params: { id: userId } }, res);
    assert.equal(state.statusCode, 200);
    assert.equal(user.userDeleted, true);
    assert.equal(user.sessionVersion, 9);
  } finally {
    User.findById = original;
    restoreTransaction();
  }
});
require('./helpers/mockEmptyPermissionConfiguration');
