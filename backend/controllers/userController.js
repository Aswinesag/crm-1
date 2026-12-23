const User = require('../models/User');
const { resolveScopePolicy, scopedQuery } = require('../services/resourceScopeService');
const { sessionVersionOf } = require('../utils/authSession');
const { resolveRoleKey } = require('../services/rbacRegistryService');
const {
  UserAdministrationError,
  activeSuperAdmin,
  assertNotLastActiveSuperAdmin,
  assertRoleChangeAllowed,
  validateAdminUpdatePayload,
  validateCreatePayload,
  validateSelfProfilePayload,
  withSession,
  withSuperAdminRemovalGuard,
} = require('../services/userAdministrationService');

const administrationError = (res, error) => {
  if (!(error instanceof UserAdministrationError)) return false;
  res.status(error.status).json({ success: false, message: error.message });
  return true;
};

const findUserById = async (id, session) => withSession(User.findById(id), session);
const saveUser = async (user, session) => user.save(session ? { session } : undefined);

// @desc    Create new user
// @route   POST /api/users
// @access  Private/Admin
const createUser = async (req, res) => {
  try {
    const { name, email, password, role, phoneNum, location } = validateCreatePayload(req.body);
    // The route's second authorization check is required even for a create,
    // because every current User record necessarily has a role.
    assertRoleChangeAllowed({
      request: req,
      targetUser: { _id: undefined, role: 'Engineer' },
      newRole: role,
    });

    // Check if user exists
    const userExists = await User.findOne({ email });
    if (userExists) {
      return res.status(400).json({ message: 'User already exists' });
    }

    // Create user
    const user = await User.create({
      name,
      email,
      password,
      role,
      phoneNum,
      location,
    });
    const safeUser = user.toObject();
    delete safeUser.password;

    res.status(201).json({
      success: true,
      data: safeUser,
      message: 'User created successfully',
    });
  } catch (error) {
    if (administrationError(res, error)) return;
    console.error('Create user error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Get all users
// @route   GET /api/users
// @access  Private/Admin
const getAllUsers = async (req, res) => {
  try {
    const policy = resolveScopePolicy(req.user, 'user_directory');
    if (!policy.allowed) return res.status(403).json({ message: 'Unsupported resource scope' });
    const projection = policy.policy === 'company_wide'
      ? 'name email role avatar isWork phoneNum location active tasksAssigned leadsCreated lastLogin userDeleted createdAt updatedAt'
      : 'name role';
    const users = await User.find(scopedQuery(req.user, 'user_directory', { userDeleted: false })).select(projection);
    res.status(200).json({
      success: true,
      data: users,
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Get self or subordinates
// @route   GET /api/users/self-or-subordinates
// @access  Private
const getSelfOrSubordinates = async (req, res) => {
  try {
    // There is no reporting-line field on User and no frontend consumer of
    // this endpoint.  Its established contract is a one-element current-user
    // array; do not infer subordinates from the RBAC hierarchy.
    const user = await User.findById(req.user.id);
    res.status(200).json({
      success: true,
      data: [user],
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Update user
// @route   PUT /api/users/:id
// @access  Private/Admin
const updateUser = async (req, res) => {
  try {
    const updates = validateAdminUpdatePayload(req.body);
    const mutate = async (session) => {
      const user = await findUserById(req.params.id, session);
      if (!user) throw new UserAdministrationError(404, 'User not found');

      const roleChanged = updates.role !== undefined && updates.role !== user.role;
      const isWorkChanged = typeof updates.isWork === 'boolean' && updates.isWork !== user.isWork;
      if (roleChanged) assertRoleChangeAllowed({ request: req, targetUser: user, newRole: updates.role });

      if (activeSuperAdmin(user) && ((roleChanged && resolveRoleKey(updates.role) !== 'super_admin') || (isWorkChanged && updates.isWork === false))) {
        await assertNotLastActiveSuperAdmin({ user, UserModel: User, session });
      }

      Object.entries(updates).forEach(([key, value]) => {
        if (value !== undefined) user[key] = value;
      });
      if (roleChanged || isWorkChanged) user.sessionVersion = sessionVersionOf(user) + 1;
      await saveUser(user, session);
      return { user, securityChanged: roleChanged || isWorkChanged };
    };

    // These input shapes can remove an active Super Admin after the record is
    // re-read in mutate(), so they always receive shared transactional guard.
    const requiresRemovalGuard = updates.isWork === false || (updates.role !== undefined && resolveRoleKey(updates.role) !== 'super_admin');
    const { user, securityChanged } = requiresRemovalGuard ? await withSuperAdminRemovalGuard({ mutate }) : await mutate();
    if (securityChanged) req.app?.get('socketSecurity')?.revokeUser(user._id);

    res.status(200).json({
      success: true,
      data: user,
      message: 'User updated successfully',
    });
  } catch (error) {
    if (administrationError(res, error)) return;
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Update self profile
// @route   PUT /api/users/me
// @access  Private
const updateSelfProfile = async (req, res) => {
  try {
    const updates = validateSelfProfilePayload(req.body);
    
    const user = await User.findByIdAndUpdate(
      req.user.id,
      updates,
      { new: true, runValidators: true }
    );

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.status(200).json({
      success: true,
      data: user,
      message: 'Profile updated successfully',
    });
  } catch (error) {
    if (administrationError(res, error)) return;
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Delete user
// @route   DELETE /api/users/:id
// @access  Private/Super Admin
const deleteUser = async (req, res) => {
  try {
    const user = await withSuperAdminRemovalGuard({ mutate: async (session) => {
      const target = await findUserById(req.params.id, session);
      if (!target) throw new UserAdministrationError(404, 'User not found');

      await assertNotLastActiveSuperAdmin({ user: target, UserModel: User, session });
      target.userDeleted = true;
      target.sessionVersion = sessionVersionOf(target) + 1;
      await saveUser(target, session);
      return target;
    } });
    req.app?.get('socketSecurity')?.revokeUser(user._id);

    res.status(200).json({
      success: true,
      message: 'User deleted successfully',
    });
  } catch (error) {
    if (administrationError(res, error)) return;
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Get deleted users
// @route   GET /api/users/trash
// @access  Private/Super Admin
const getDeletedUsers = async (req, res) => {
  try {
    const policy = resolveScopePolicy(req.user, 'user_directory');
    if (!policy.allowed) return res.status(403).json({ message: 'Unsupported resource scope' });
    const projection = policy.policy === 'company_wide'
      ? 'name email role avatar isWork phoneNum location active tasksAssigned leadsCreated lastLogin userDeleted createdAt updatedAt'
      : 'name role';
    const users = await User.find(scopedQuery(req.user, 'user_directory', { userDeleted: true })).select(projection);
    res.status(200).json({
      success: true,
      data: users,
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Delete avatar
// @route   DELETE /api/users/me/avatar
// @access  Private
const deleteAvatar = async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.user.id,
      { avatar: '' },
      { new: true }
    );

    res.status(200).json({
      success: true,
      data: user,
      message: 'Avatar deleted successfully',
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  createUser,
  getAllUsers,
  getSelfOrSubordinates,
  updateUser,
  updateSelfProfile,
  deleteUser,
  getDeletedUsers,
  deleteAvatar,
};
