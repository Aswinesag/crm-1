const User = require('../models/User');
const crypto = require('crypto');
const sendEmail = require('../utils/sendEmail');
const { isRuntimeRoleSupported } = require('../services/roleAvailabilityService');
const { loadAuthorizationContext } = require('../services/authorizationService');
const {
  AuthConfigurationError,
  isActiveAccount,
  issueSessionToken,
  sessionVersionOf,
} = require('../utils/authSession');

// Generate JWT Token
const generateToken = (user) => issueSessionToken(user);

// @desc    Login user
// @route   POST /api/auth/login
// @access  Public
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validate email & password
    if (!email || !password) {
      return res.status(400).json({ message: 'Please provide email and password' });
    }

    // Check for user
    const user = await User.findOne({ email }).select('+password');
    
    if (!isActiveAccount(user) || !isRuntimeRoleSupported(user.role)) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    // Check password
    const isMatch = await user.verifyPassword(password);

    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }
    const context = await loadAuthorizationContext({ user });
    if (!context.allowed) return res.status(context.status === 503 ? 503 : 401).json({ message: context.status === 503 ? 'Authorization service unavailable' : 'Invalid credentials' });

    // Update last login
    user.lastLogin = Date.now();
    await user.save();

    // Generate token
    const token = generateToken(user);

    res.status(200).json({
      success: true,
      token,
      message: 'Login successful',
      data: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        avatar: user.avatar,
        phoneNum: user.phoneNum,
        location: user.location,
        active: user.active,
      },
    });
  } catch (error) {
    if (error instanceof AuthConfigurationError) {
      return res.status(503).json({ message: 'Authentication service unavailable' });
    }
    console.error('Login failed');
    res.status(500).json({ message: 'Server error during login' });
  }
};

// @desc    Logout user
// @route   GET /api/auth/logout
// @access  Private
const logout = async (req, res) => {
  try {
    if (req.user?._id) {
      await User.updateOne(
        { _id: req.user._id, userDeleted: { $ne: true } },
        { $inc: { sessionVersion: 1 } }
      );
      req.app?.get('socketSecurity')?.revokeUser(req.user._id);
    }
    res.status(200).json({
      success: true,
      message: 'Logged out successfully',
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error during logout' });
  }
};

// @desc    Get current logged in user
// @route   GET /api/auth/me
// @access  Private
const getMe = async (req, res) => {
  try {
    res.status(200).json({
      success: true,
      data: req.user,
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Forgot password
// @route   POST /api/auth/forgot-password
// @access  Public
const forgotPassword = async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const genericMessage = 'If an active account matches this email, a password-reset link has been sent.';
    if (!email) return res.status(400).json({ success: false, message: 'Email is required' });
    const user = await User.findOne({ email, userDeleted: { $ne: true }, isWork: { $ne: false } }).select('+resetPasswordTokenHash +resetPasswordExpiresAt');
    if (!user) return res.status(200).json({ success: true, message: genericMessage });

    const token = crypto.randomBytes(32).toString('hex');
    user.resetPasswordTokenHash = crypto.createHash('sha256').update(token).digest('hex');
    user.resetPasswordExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await user.save({ validateBeforeSave: false });
    const frontendBase = (process.env.FRONTEND_URL || String(process.env.API_URL || '').split(',')[0] || 'http://localhost:5173').replace(/\/$/, '');
    const resetUrl = `${frontendBase}/reset-password/${user._id}/${token}`;
    try {
      await sendEmail({ to: user.email, subject: 'Reset your CRM password', text: `Use this link to reset your password within 30 minutes:\n${resetUrl}\n\nIf you did not request a password reset, you can ignore this email.` });
    } catch (emailError) {
      user.resetPasswordTokenHash = undefined;
      user.resetPasswordExpiresAt = undefined;
      await user.save({ validateBeforeSave: false });
      console.error('Password reset email could not be sent:', emailError.message);
    }
    res.status(200).json({ success: true, message: genericMessage });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Reset password
// @route   POST /api/auth/reset-password/:id/:token
// @access  Public
const resetPassword = async (req, res) => {
  try {
    const { password } = req.body;
    const { id, token } = req.params;
    if (!password || String(password).length < 8) return res.status(400).json({ success: false, message: 'Password must be at least 8 characters long' });
    if (!id || !token) return res.status(400).json({ success: false, message: 'Invalid password reset link' });
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const user = await User.findOne({ _id: id, userDeleted: { $ne: true }, isWork: { $ne: false }, resetPasswordTokenHash: tokenHash, resetPasswordExpiresAt: { $gt: new Date() } }).select('+password +resetPasswordTokenHash +resetPasswordExpiresAt');
    if (!user) return res.status(400).json({ success: false, message: 'This password reset link is invalid or has expired' });
    user.password = password;
    user.resetPasswordTokenHash = undefined;
    user.resetPasswordExpiresAt = undefined;
    user.sessionVersion = sessionVersionOf(user) + 1;
    await user.save();
    req.app?.get('socketSecurity')?.revokeUser(user._id);
    res.status(200).json({ success: true, message: 'Password reset successful. You can now sign in.' });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  login,
  logout,
  getMe,
  forgotPassword,
  resetPassword,
};
