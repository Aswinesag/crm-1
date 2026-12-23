const jwt = require('jsonwebtoken');

class AuthConfigurationError extends Error {
  constructor() {
    super('Authentication configuration is unavailable');
    this.name = 'AuthConfigurationError';
  }
}

const getJwtSecret = () => {
  const secret = String(process.env.JWT_SECRET || '').trim();
  if (!secret) throw new AuthConfigurationError();
  return secret;
};

// Existing user records and tokens predate sessionVersion. Treat an absent value as
// version zero so they continue to work until an account-security event occurs.
const sessionVersionOf = (user) => {
  const version = Number(user?.sessionVersion);
  return Number.isSafeInteger(version) && version >= 0 ? version : 0;
};

const isActiveAccount = (user) => Boolean(user) && user.userDeleted !== true && user.isWork !== false;

const issueSessionToken = (user) => {
  const id = String(user?._id || user?.id || '').trim();
  if (!id) throw new TypeError('A user id is required to issue a session token');

  return jwt.sign(
    { id, sv: sessionVersionOf(user) },
    getJwtSecret(),
    { algorithm: 'HS256', expiresIn: '30d' }
  );
};

const verifySessionToken = (token) => {
  const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
  const id = typeof decoded?.id === 'string' ? decoded.id.trim() : '';
  const sessionVersion = decoded?.sv === undefined ? 0 : decoded.sv;

  if (!id || !Number.isSafeInteger(sessionVersion) || sessionVersion < 0 || !Number.isFinite(decoded?.exp)) {
    throw new jwt.JsonWebTokenError('Invalid token claims');
  }

  return { userId: id, sessionVersion };
};

module.exports = {
  AuthConfigurationError,
  getJwtSecret,
  isActiveAccount,
  issueSessionToken,
  sessionVersionOf,
  verifySessionToken,
};
