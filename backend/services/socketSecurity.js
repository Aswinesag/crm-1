const User = require('../models/User');
const { verifySessionToken, isActiveAccount, sessionVersionOf } = require('../utils/authSession');
const { resolveRoleKey } = require('./rbacRegistryService');
const { isRuntimeRoleSupported } = require('./roleAvailabilityService');
const { resolvePermission, loadAuthorizationContext } = require('./authorizationService');

// No client event joins rooms. Only the verified user may enter their own room;
// the two existing presence-admin rooms are assigned from the database role.
const configureSocketSecurity = (io, { revalidateIntervalMs = 15000 } = {}) => {
  const sessions = new Map();
  const online = new Map();

  const validate = async (entry) => {
    try {
      const claims = verifySessionToken(entry.token);
      const user = await User.findById(claims.userId).select('-password');
      if (!isActiveAccount(user) || String(user._id) !== entry.userId
        || sessionVersionOf(user) !== claims.sessionVersion || claims.sessionVersion !== entry.version
        || user.role !== entry.role || !isRuntimeRoleSupported(user.role)) return null;
      if (!(await loadAuthorizationContext({ user })).allowed) return null;
      return user;
    } catch (_) { return null; }
  };
  const canSeePresence = async (user) => {
    if (!['admin', 'super_admin'].includes(resolveRoleKey(user.role))) return false;
    try { return (await resolvePermission({ user, moduleKey: 'user_management', actionKey: 'view' })).allowed === true; }
    catch (_) { return false; }
  };
  const sendPresence = async (payload) => {
    for (const [socket, entry] of sessions) {
      if (!socket.connected) continue;
      const user = await validate(entry);
      if (!user) { socket.disconnect(true); continue; }
      if (await canSeePresence(user)) {
        // Revalidate after the permission lookup, before sending protected data.
        if (socket.connected && await validate(entry)) socket.emit('userOnline', payload);
        else socket.disconnect(true);
      }
    }
  };

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string' || !token) return next(new Error('Authentication required'));
      const claims = verifySessionToken(token);
      const user = await User.findById(claims.userId).select('-password');
      if (!isActiveAccount(user) || sessionVersionOf(user) !== claims.sessionVersion || !isRuntimeRoleSupported(user.role)) {
        return next(new Error('Authentication required'));
      }
      if (!(await loadAuthorizationContext({ user })).allowed) return next(new Error('Authentication required'));
      socket.data.session = { token, userId: String(user._id), role: user.role, version: claims.sessionVersion };
      return next();
    } catch (_) { return next(new Error('Authentication required')); }
  });

  io.on('connection', (socket) => {
    const entry = socket.data.session;
    sessions.set(socket, entry);
    socket.join(`user:${entry.userId}`);
    const roleKey = resolveRoleKey(entry.role);
    if (roleKey === 'admin' || roleKey === 'super_admin') socket.join(`role:${roleKey === 'admin' ? 'Admin' : 'Super Admin'}`);
    if (!online.has(entry.userId)) online.set(entry.userId, new Set());
    online.get(entry.userId).add(socket);

    // Any client event is revalidated. No client event is registered to join
    // or leave rooms, impersonate another user, or emit protected information.
    socket.use(async (_packet, next) => {
      if (await validate(entry)) return next();
      socket.disconnect(true);
      return next(new Error('Authentication required'));
    });
    socket.on('error', () => {});

    void sendPresence({ userId: entry.userId, role: entry.role, socketCount: online.get(entry.userId).size });
    void (async () => {
      const user = await validate(entry);
      if (!user) return socket.disconnect(true);
      const visible = await canSeePresence(user)
        ? [...online].map(([userId, sockets]) => ({ userId, socketCount: sockets.size }))
        : [{ userId: entry.userId, socketCount: online.get(entry.userId)?.size || 0 }];
      if (socket.connected && await validate(entry)) socket.emit('userOnline', visible);
    })();

    socket.on('disconnect', () => {
      sessions.delete(socket);
      const sockets = online.get(entry.userId);
      if (!sockets) return;
      sockets.delete(socket);
      const socketCount = sockets.size;
      if (!socketCount) online.delete(entry.userId);
      void sendPresence({ userId: entry.userId, role: entry.role, socketCount });
    });
  });

  const timer = setInterval(() => {
    for (const [socket, entry] of sessions) {
      void validate(entry).then((user) => { if (!user) socket.disconnect(true); });
    }
  }, revalidateIntervalMs);
  timer.unref();
  io.engine.on('close', () => clearInterval(timer));
  return {
    revokeUser(userId) {
      for (const [socket, entry] of sessions) if (entry.userId === String(userId)) socket.disconnect(true);
    },
    revokeRole(roleKey) {
      for (const [socket, entry] of sessions) if (resolveRoleKey(entry.role) === roleKey) socket.disconnect(true);
    },
  };
};

module.exports = { configureSocketSecurity };
