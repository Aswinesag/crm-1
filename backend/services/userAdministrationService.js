const { resolveRoleKey } = require('./rbacRegistryService');
const { isAssignableRole } = require('./roleAvailabilityService');
const mongoose = require('mongoose');
const SuperAdminGuard = require('../models/SuperAdminGuard');

const SUPER_ADMIN_GUARD_ID = 'active-super-admin';

class UserAdministrationError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'UserAdministrationError';
    this.status = status;
  }
}

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
const sameId = (left, right) => String(left || '') === String(right || '');

const CREATE_FIELDS = ['name', 'email', 'password', 'role', 'phoneNum', 'location'];
const ADMIN_UPDATE_FIELDS = ['name', 'email', 'role', 'phoneNum', 'location', 'isWork'];
const SELF_PROFILE_FIELDS = ['name', 'phoneNum', 'location', 'avatar'];
const PROTECTED_SECURITY_FIELDS = new Set([
  '_id',
  'password',
  'passwordHash',
  'sessionVersion',
  'assignmentGuardVersion',
  'userDeleted',
  'resetPasswordTokenHash',
  'resetPasswordExpiresAt',
  'roleKey',
  'permissions',
  'permission',
  'isAdmin',
  'isSuperAdmin',
  'authenticationSecret',
  'authSecret',
  'active',
]);

const pickAllowedFields = (body, fields) => Object.fromEntries(
  fields.filter((field) => hasOwn(body, field) && body[field] !== undefined)
    .map((field) => [field, body[field]])
);

const rejectProtectedFields = (body, allowed = new Set()) => {
  if (Object.keys(body || {}).some((field) => PROTECTED_SECURITY_FIELDS.has(field) && !allowed.has(field))) {
    throw new UserAdministrationError(400, 'Security-sensitive fields cannot be changed through this endpoint');
  }
};

const requestedRoleKey = (role) => {
  const roleKey = resolveRoleKey(role);
  if (!roleKey || !isAssignableRole(role)) {
    throw new UserAdministrationError(400, 'Invalid role');
  }
  return roleKey;
};

const validateCreatePayload = (body) => {
  // Password is needed at creation; it remains forbidden on generic updates.
  rejectProtectedFields(body, new Set(['password']));
  if (!hasOwn(body, 'role')) throw new UserAdministrationError(400, 'Role is required');
  requestedRoleKey(body.role);
  return pickAllowedFields(body, CREATE_FIELDS);
};

const validateAdminUpdatePayload = (body) => {
  rejectProtectedFields(body);
  if (hasOwn(body, 'role')) {
    if (Object.keys(body).some((field) => !ADMIN_UPDATE_FIELDS.includes(field))) throw new UserAdministrationError(400, 'Unexpected user update fields');
    requestedRoleKey(body.role);
  }
  if (hasOwn(body, 'isWork') && typeof body.isWork !== 'boolean') {
    throw new UserAdministrationError(400, 'Account status must be a boolean');
  }
  return pickAllowedFields(body, ADMIN_UPDATE_FIELDS);
};

const validateSelfProfilePayload = (body) => {
  rejectProtectedFields(body);
  return pickAllowedFields(body, SELF_PROFILE_FIELDS);
};

// The role-assignment middleware records the separately authorized decision.
// Requiring it again at the write boundary keeps direct controller use
// fail-closed if a route is ever misconfigured.
const assertRoleAssignmentContext = ({ request, targetRoleKey }) => {
  const context = request.roleAssignmentAuthorization;
  if (!context || context.targetRoleKey !== targetRoleKey || !context.actorRoleKey) {
    throw new UserAdministrationError(403, 'Not authorized');
  }
  return context.actorRoleKey;
};

const actorRoleKey = (request) => request.authorization?.roleKey || null;

const assertRoleChangeAllowed = ({ request, targetUser, newRole }) => {
  const targetRoleKey = requestedRoleKey(newRole);
  const assignmentActorRoleKey = assertRoleAssignmentContext({ request, targetRoleKey });

  if (actorRoleKey(request) !== assignmentActorRoleKey || sameId(request.user?._id, targetUser?._id)) {
    throw new UserAdministrationError(403, 'Not authorized');
  }

  return targetRoleKey;
};

const activeSuperAdmin = (user) => (
  resolveRoleKey(user?.role) === 'super_admin'
  && user.userDeleted !== true
  && user.isWork !== false
);

const withSession = (operation, session) => (
  session && operation && typeof operation.session === 'function' ? operation.session(session) : operation
);

const assertNotLastActiveSuperAdmin = async ({ user, UserModel, session }) => {
  if (!activeSuperAdmin(user)) return;
  const count = await withSession(UserModel.countDocuments({
    role: { $in: ['Super Admin', 'super_admin'] },
    // MongoDB's $in also matches elements of arrays. A malformed array role
    // is not an active Super Admin identity and must not inflate the count.
    $expr: { $eq: [{ $type: '$role' }, 'string'] },
    userDeleted: { $ne: true },
    isWork: { $ne: false },
  }), session);
  if (count <= 1) {
    throw new UserAdministrationError(409, 'Cannot remove the last active Super Admin');
  }
};

// The guard is established before the transaction, so concurrent first use
// cannot leave two callers racing to create the singleton.  A duplicate-key
// result means another caller established it and is therefore safe to ignore.
const ensureSuperAdminGuard = async ({ GuardModel = SuperAdminGuard } = {}) => {
  try {
    await GuardModel.updateOne(
      { _id: SUPER_ADMIN_GUARD_ID },
      { $setOnInsert: { revision: 0 } },
      { upsert: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
};

// MongoDB transactions alone permit writes to different User documents from
// the same snapshot.  Incrementing this shared record inside every protected
// transaction creates a write conflict, so withTransaction retries one caller
// and the active Super Admin count is re-evaluated against current data.
const withSuperAdminRemovalGuard = async ({
  mutate,
  mongooseInstance = mongoose,
  GuardModel = SuperAdminGuard,
} = {}) => {
  if (typeof mutate !== 'function') throw new TypeError('A guarded mutation callback is required');
  await ensureSuperAdminGuard({ GuardModel });

  const session = await mongooseInstance.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const lock = await GuardModel.updateOne(
        { _id: SUPER_ADMIN_GUARD_ID },
        { $inc: { revision: 1 } },
        { session }
      );
      if (!lock?.matchedCount) {
        throw new UserAdministrationError(503, 'Administrative safety coordination is unavailable');
      }
      result = await mutate(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
};

module.exports = {
  ADMIN_UPDATE_FIELDS,
  CREATE_FIELDS,
  PROTECTED_SECURITY_FIELDS,
  SELF_PROFILE_FIELDS,
  SUPER_ADMIN_GUARD_ID,
  UserAdministrationError,
  activeSuperAdmin,
  assertNotLastActiveSuperAdmin,
  assertRoleAssignmentContext,
  assertRoleChangeAllowed,
  pickAllowedFields,
  requestedRoleKey,
  ensureSuperAdminGuard,
  validateAdminUpdatePayload,
  validateCreatePayload,
  validateSelfProfilePayload,
  withSession,
  withSuperAdminRemovalGuard,
};
