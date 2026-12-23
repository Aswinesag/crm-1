const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const User = require('../models/User');
const SuperAdminGuard = require('../models/SuperAdminGuard');
const userController = require('../controllers/userController');
const { createAuthorizeMiddleware } = require('../middleware/authorize');
const { createRoleAssignmentMiddleware } = require('../middleware/authorizeRoleAssignment');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const { resolvePermission } = require('../services/authorizationService');
const {
  assertNotLastActiveSuperAdmin,
  validateCreatePayload,
  withSuperAdminRemovalGuard,
} = require('../services/userAdministrationService');

const actorId = '507f1f77bcf86cd799439011';
const targetId = '507f1f77bcf86cd799439012';
const activeTarget = async () => ({ allowed: true });

const makeResponse = () => {
  const state = { statusCode: 200, payload: null, next: false };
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

const invokeMiddleware = async (handler, req) => {
  const { state, res } = makeResponse();
  await handler(req, res, () => { state.next = true; });
  return state;
};

const user = (overrides = {}) => ({
  _id: targetId,
  role: 'Coordinator',
  userDeleted: false,
  isWork: true,
  sessionVersion: 0,
  name: 'Target User',
  email: 'target@example.com',
  phoneNum: '1234567890',
  location: '',
  save: async () => {},
  ...overrides,
});

const authorizedRequest = (overrides = {}) => ({
  user: user({ _id: actorId, role: 'Admin' }),
  authorization: { roleKey: 'admin', registryVersion: 'rbac-workbook-v1' },
  ...overrides,
});

test('central authorization receives the exact user-management view, create, edit and delete decisions', async () => {
  const calls = [];
  const middleware = createAuthorizeMiddleware(async (input) => {
    calls.push([input.moduleKey, input.actionKey]);
    return { allowed: true, roleKey: 'admin', registryVersion: 'rbac-workbook-v1' };
  });

  for (const action of ['view', 'create', 'edit', 'delete']) {
    const state = await invokeMiddleware(middleware('user_management', action), authorizedRequest());
    assert.equal(state.next, true);
  }
  assert.deepEqual(calls, [
    ['user_management', 'view'],
    ['user_management', 'create'],
    ['user_management', 'edit'],
    ['user_management', 'delete'],
  ]);
});

test('central user-management middleware rejects unauthorized requests', async () => {
  const middleware = createAuthorizeMiddleware(async () => ({ allowed: false, status: 403 }));
  const state = await invokeMiddleware(middleware('user_management', 'edit'), authorizedRequest());
  assert.equal(state.statusCode, 403);
  assert.deepEqual(state.payload, { success: false, message: 'Not authorized' });
});

test('role assignment requires the separate role-permission assign decision and records the approved context', async () => {
  const calls = [];
  const middleware = createRoleAssignmentMiddleware(async (input) => {
    calls.push([input.moduleKey, input.actionKey]);
    return { allowed: true, roleKey: 'admin', registryVersion: 'rbac-workbook-v1' };
  }, activeTarget);
  const req = authorizedRequest({ body: { role: 'Engineer' } });
  const state = await invokeMiddleware(middleware(), req);
  assert.equal(state.next, true);
  assert.deepEqual(calls, [['role_permission_settings', 'assign']]);
  assert.deepEqual(req.roleAssignmentAuthorization, {
    actorRoleKey: 'admin', targetRoleKey: 'engineer', registryVersion: 'rbac-workbook-v1',
  });
});

test('role assignment follows the registry, rejects absent privilege and invalid or forged roles', async () => {
  const denied = createRoleAssignmentMiddleware(async () => ({ allowed: false, status: 403 }));
  const deniedState = await invokeMiddleware(denied(), authorizedRequest({ body: { role: 'Super Admin', permissions: ['role_permission_settings:assign'], userId: 'forged' } }));
  assert.equal(deniedState.statusCode, 403);

  const admin = createRoleAssignmentMiddleware(async () => ({ allowed: true, roleKey: 'admin' }), activeTarget);
  const superAdminState = await invokeMiddleware(admin(), authorizedRequest({ body: { role: 'Super Admin' } }));
  assert.equal(superAdminState.next, true);

  const coordinator = createRoleAssignmentMiddleware(async () => ({ allowed: false, status: 403 }));
  const adminRoleState = await invokeMiddleware(coordinator(), authorizedRequest({ user: user({ _id: actorId, role: 'Coordinator' }), body: { role: 'Admin' } }));
  assert.equal(adminRoleState.statusCode, 403);

  const mismatched = createRoleAssignmentMiddleware(async () => ({ allowed: true, roleKey: 'super_admin' }));
  assert.equal((await invokeMiddleware(mismatched(), authorizedRequest({ body: { role: 'Super Admin' } }))).statusCode, 403);

  const canonicalState = await invokeMiddleware(admin(), authorizedRequest({ body: { role: 'super_admin' } }));
  assert.equal(canonicalState.next, true);
  const canonicalActor = await invokeMiddleware(admin(), authorizedRequest({ user: user({ _id: actorId, role: 'admin' }), body: { role: 'super_admin' } }));
  assert.equal(canonicalActor.next, true);
  assert.equal((await invokeMiddleware(admin(), authorizedRequest({ body: { role: 'manager' } }))).next, true);
  assert.equal((await invokeMiddleware(admin(), authorizedRequest({ body: { role: 'unknown_role' } }))).statusCode, 400);
});

test('assignment rejects inactive or unavailable target roles', async () => {
  const permission = async () => ({ allowed: true, roleKey: 'admin' });
  for (const [result, status] of [[{ allowed: false, status: 403 }, 400], [{ allowed: false, status: 503 }, 503]]) {
    const handler = createRoleAssignmentMiddleware(permission, async () => result);
    const state = await invokeMiddleware(handler(), authorizedRequest({ body: { role: 'engineer' } }));
    assert.equal(state.statusCode, status); assert.equal(state.next, false);
  }
});

test('role update rejects unexpected fields before writing', async () => {
  const { state, res } = makeResponse();
  await userController.updateUser(authorizedRequest({ params: { id: targetId }, body: { role: 'engineer', arbitrary: 'forged' } }), res);
  assert.equal(state.statusCode, 400);
});

test('Coordinator and Engineer are denied Super Admin assignment by their actual workbook grants', async () => {
  const registry = { ...buildRegistryFromWorkbook(), active: true };
  const models = {
    PermissionRegistry: { findOne: async () => registry },
    Role: { findOne: async ({ key }) => ({ ...registry.roles.find((entry) => entry.key === key), active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum }) },
  };
  const assignment = createRoleAssignmentMiddleware((input) => resolvePermission({ ...input, models }));
  for (const role of ['Coordinator', 'Engineer']) {
    const req = authorizedRequest({ user: user({ _id: actorId, role }), body: { role: 'Super Admin', permissions: ['role_permission_settings:assign'] } });
    assert.equal((await invokeMiddleware(assignment(), req)).statusCode, 403);
    assert.equal((await resolvePermission({ user: req.user, moduleKey: 'user_management', actionKey: 'edit', models })).status, 403);
  }
});

test('authorized Admin may delete a Super Admin when another remains, invalidating the target session', async () => {
  const original = User.findById;
  const originalCount = User.countDocuments;
  const restoreTransaction = mockUserAdministrationTransaction();
  try {
    const superAdmin = user({ role: 'Super Admin', sessionVersion: 2 });
    User.findById = async () => superAdmin;
    User.countDocuments = async () => 2;
    let result = makeResponse();
    await userController.deleteUser(authorizedRequest({ params: { id: targetId } }), result.res);
    assert.equal(result.state.statusCode, 200);
    assert.equal(superAdmin.userDeleted, true);
    assert.equal(superAdmin.sessionVersion, 3);

    const ordinaryUser = user({ role: 'Engineer', sessionVersion: 6 });
    User.findById = async () => ordinaryUser;
    result = makeResponse();
    await userController.deleteUser(authorizedRequest({ params: { id: targetId } }), result.res);
    assert.equal(result.state.statusCode, 200);
    assert.equal(ordinaryUser.userDeleted, true);
    assert.equal(ordinaryUser.sessionVersion, 7);
  } finally {
    User.findById = original;
    User.countDocuments = originalCount;
    restoreTransaction();
  }
});

test('authorized Admin may edit a Super Admin account', async () => {
  const original = User.findById;
  const superAdmin = user({ role: 'Super Admin', email: 'super@example.com' });
  User.findById = async () => superAdmin;
  try {
    const { state, res } = makeResponse();
    await userController.updateUser(authorizedRequest({
      params: { id: targetId },
      body: { email: 'redirected@example.com' },
    }), res);
    assert.equal(state.statusCode, 200);
    assert.equal(superAdmin.email, 'redirected@example.com');
  } finally {
    User.findById = original;
  }
});

test('socket revocation and session version follow committed security changes, not unchanged fields', async () => {
  const original = User.findById;
  const restoreTransaction = mockUserAdministrationTransaction();
  const revoked = [];
  let target;
  User.findById = async () => target;
  const run = async (body, roleKey) => {
    const result = makeResponse();
    const request = authorizedRequest({
      params: { id: targetId }, body,
      app: { get: () => ({ revokeUser: (id) => revoked.push(id) }) },
      ...(roleKey ? { roleAssignmentAuthorization: { actorRoleKey: 'admin', targetRoleKey: roleKey, registryVersion: 'rbac-workbook-v1' } } : {}),
    });
    await userController.updateUser(request, result.res);
    return result.state;
  };
  try {
    target = user({ role: 'Coordinator', sessionVersion: 2 });
    assert.equal((await run({ name: 'Changed', email: 'new@example.com' })).statusCode, 200);
    assert.equal(target.sessionVersion, 2); assert.equal(revoked.length, 0);
    assert.equal((await run({ isWork: true })).statusCode, 200);
    assert.equal(target.sessionVersion, 2); assert.equal(revoked.length, 0);
    assert.equal((await run({ role: 'Engineer' }, 'engineer')).statusCode, 200);
    assert.equal(target.sessionVersion, 3); assert.equal(revoked.length, 1);
    assert.equal((await run({ isWork: false })).statusCode, 200);
    assert.equal(target.sessionVersion, 4); assert.equal(revoked.length, 2);
    assert.equal((await run({ isWork: false })).statusCode, 200);
    assert.equal(target.sessionVersion, 4); assert.equal(revoked.length, 2);
    assert.equal((await run({ isWork: true })).statusCode, 200);
    assert.equal(target.sessionVersion, 5); assert.equal(revoked.length, 3);
    target.save = async () => { throw new Error('save failed'); };
    assert.equal((await run({ isWork: false })).statusCode, 500);
    assert.equal(revoked.length, 3);
  } finally {
    User.findById = original;
    restoreTransaction();
  }
});

test('user update ignores non-allowlisted fields and rejects protected security fields', async () => {
  const target = user();
  const original = User.findById;
  User.findById = async () => target;
  try {
    const { state, res } = makeResponse();
    await userController.updateUser(authorizedRequest({
      params: { id: targetId },
      body: { name: 'Changed', sessionVersion: 999, userDeleted: true },
    }), res);
    assert.equal(state.statusCode, 400);
    assert.equal(target.name, 'Target User');
    assert.equal(target.sessionVersion, 0);
    assert.equal(target.userDeleted, false);
  } finally {
    User.findById = original;
  }
});

test('authorized role change and deactivation each invalidate the target session exactly once', async () => {
  const original = User.findById;
  const restoreTransaction = mockUserAdministrationTransaction();
  try {
    const roleTarget = user({ role: 'Coordinator', sessionVersion: 4 });
    User.findById = async () => roleTarget;
    let result = makeResponse();
    await userController.updateUser(authorizedRequest({
      params: { id: targetId },
      body: { role: 'Engineer' },
      roleAssignmentAuthorization: { actorRoleKey: 'admin', targetRoleKey: 'engineer' },
    }), result.res);
    assert.equal(result.state.statusCode, 200);
    assert.equal(roleTarget.role, 'Engineer');
    assert.equal(roleTarget.sessionVersion, 5);

    const promotedTarget = user({ role: 'Engineer', sessionVersion: 5 });
    User.findById = async () => promotedTarget;
    result = makeResponse();
    await userController.updateUser(authorizedRequest({
      params: { id: targetId }, body: { role: 'Super Admin' },
      roleAssignmentAuthorization: { actorRoleKey: 'admin', targetRoleKey: 'super_admin' },
    }), result.res);
    assert.equal(result.state.statusCode, 200);
    assert.equal(promotedTarget.role, 'Super Admin');
    assert.equal(promotedTarget.sessionVersion, 6);

    const inactiveTarget = user({ role: 'Engineer', sessionVersion: 7 });
    User.findById = async () => inactiveTarget;
    result = makeResponse();
    await userController.updateUser(authorizedRequest({
      params: { id: targetId },
      body: { isWork: false },
    }), result.res);
    assert.equal(result.state.statusCode, 200);
    assert.equal(inactiveTarget.isWork, false);
    assert.equal(inactiveTarget.sessionVersion, 8);
  } finally {
    User.findById = original;
    restoreTransaction();
  }
});

test('controller rejects self-escalation and prevents removal of the last active Super Admin', async () => {
  const originalFindById = User.findById;
  const originalCountDocuments = User.countDocuments;
  const restoreTransaction = mockUserAdministrationTransaction();
  try {
    const self = user({ _id: actorId, role: 'Admin' });
    User.findById = async () => self;
    let result = makeResponse();
    await userController.updateUser({
      ...authorizedRequest({
        user: user({ _id: actorId, role: 'Super Admin' }),
        authorization: { roleKey: 'super_admin' },
        params: { id: actorId },
        body: { role: 'Super Admin' },
        roleAssignmentAuthorization: { actorRoleKey: 'super_admin', targetRoleKey: 'super_admin' },
      }),
    }, result.res);
    assert.equal(result.state.statusCode, 403);
    assert.equal(self.role, 'Admin');

    const onlySuperAdmin = user({ role: 'Super Admin' });
    User.findById = async () => onlySuperAdmin;
    User.countDocuments = async () => 1;
    result = makeResponse();
    await userController.updateUser({
      ...authorizedRequest({
        user: user({ _id: actorId, role: 'Super Admin' }),
        authorization: { roleKey: 'super_admin' },
        params: { id: targetId },
        body: { isWork: false },
      }),
    }, result.res);
    assert.equal(result.state.statusCode, 409);
    assert.equal(onlySuperAdmin.isWork, true);
    result = makeResponse();
    await userController.deleteUser(authorizedRequest({ params: { id: targetId } }), result.res);
    assert.equal(result.state.statusCode, 409);
    assert.equal(onlySuperAdmin.userDeleted, false);
  } finally {
    User.findById = originalFindById;
    User.countDocuments = originalCountDocuments;
    restoreTransaction();
  }
});

test('mock-serialized mixed Super Admin removals leave one active Super Admin', async () => {
  const users = [
    user({ _id: 'super-admin-a', role: 'Super Admin' }),
    user({ _id: 'super-admin-b', role: 'super_admin' }),
  ];
  const query = (resolver) => ({ session: async () => resolver() });
  const UserModel = {
    findById(id) { return query(() => users.find((entry) => entry._id === id) || null); },
    countDocuments(filter) { assert.deepEqual(filter.role.$in, ['Super Admin', 'super_admin']); return query(() => users.filter((entry) => filter.role.$in.includes(entry.role) && !entry.userDeleted && entry.isWork).length); },
  };

  let transactionTail = Promise.resolve();
  const mongooseInstance = {
    startSession: async () => ({
      async withTransaction(callback) {
        const previous = transactionTail;
        let release;
        transactionTail = new Promise((resolve) => { release = resolve; });
        await previous;
        try {
          return await callback();
        } finally {
          release();
        }
      },
      endSession: async () => {},
    }),
  };
  let guardExists = false;
  const GuardModel = {
    async updateOne(_filter, update) {
      if (update.$setOnInsert) {
        guardExists = true;
        return { matchedCount: 1 };
      }
      return { matchedCount: guardExists ? 1 : 0 };
    },
  };
  const remove = (id) => withSuperAdminRemovalGuard({
    mongooseInstance,
    GuardModel,
    mutate: async (session) => {
      const target = await UserModel.findById(id).session(session);
      await assertNotLastActiveSuperAdmin({ user: target, UserModel, session });
      target.userDeleted = true;
    },
  });

  const results = await Promise.allSettled([remove('super-admin-a'), remove('super-admin-b')]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal(users.filter((entry) => ['Super Admin', 'super_admin'].includes(entry.role) && !entry.userDeleted && entry.isWork).length, 1);
});

test('self-or-subordinates preserves its established current-user-only contract', async () => {
  const currentUser = user({ _id: actorId });
  const original = User.findById;
  User.findById = async (id) => {
    assert.equal(id, actorId);
    return currentUser;
  };
  try {
    const { state, res } = makeResponse();
    await userController.getSelfOrSubordinates({ user: { id: actorId } }, res);
    assert.equal(state.statusCode, 200);
    assert.deepEqual(state.payload.data, [currentUser]);
  } finally {
    User.findById = original;
  }
});

test('legacy-to-canonical Super Admin change retains last-account protection and invalidates session', async () => {
  const originalFind = User.findById, originalCount = User.countDocuments;
  const target = user({ role: 'Super Admin', sessionVersion: 4 }); let revocations = 0;
  User.findById = async () => target; User.countDocuments = async () => 1;
  const restoreGuard = mockUserAdministrationTransaction();
  try {
    let result = makeResponse();
    await userController.updateUser(authorizedRequest({ params: { id: targetId }, body: { role: 'super_admin' }, roleAssignmentAuthorization: { actorRoleKey: 'admin', targetRoleKey: 'super_admin' }, app: { get: () => ({ revokeUser: () => { revocations++; } }) } }), result.res);
    assert.equal(result.state.statusCode, 200); assert.equal(target.role, 'super_admin');
    assert.equal(target.sessionVersion, 5); assert.equal(revocations, 1);
    result = makeResponse();
    await userController.updateUser(authorizedRequest({ params: { id: targetId }, body: { isWork: false } }), result.res);
    assert.equal(result.state.statusCode, 409); assert.equal(target.isWork, true);
  } finally { User.findById = originalFind; User.countDocuments = originalCount; restoreGuard(); }
});

test('self-profile and create payloads cannot write protected fields or arbitrary canonical roles', async () => {
  const original = User.findByIdAndUpdate;
  let updateCalled = false;
  User.findByIdAndUpdate = async () => { updateCalled = true; return user(); };
  try {
    const { state, res } = makeResponse();
    await userController.updateSelfProfile({
      user: { id: actorId },
      body: { name: 'Changed', role: 'Super Admin', sessionVersion: 99 },
    }, res);
    assert.equal(state.statusCode, 400);
    assert.equal(updateCalled, false);
    assert.equal(validateCreatePayload({ role: 'super_admin' }).role, 'super_admin');
    assert.equal(validateCreatePayload({ role: 'manager' }).role, 'manager');
    assert.throws(() => validateCreatePayload({ role: 'unknown_role' }), /Invalid role/);
    assert.equal(validateCreatePayload({ role: 'Super Admin', password: 'test-password' }).password, 'test-password');
    assert.throws(() => validateCreatePayload({ role: 'Super Admin', password: 'test-password', sessionVersion: 99 }), /Security-sensitive/);
  } finally {
    User.findByIdAndUpdate = original;
  }
});
require('./helpers/mockEmptyPermissionConfiguration');
