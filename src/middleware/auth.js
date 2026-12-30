const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { query } = require('../config/db');
const AppError = require('../utils/AppError');

async function authenticate(req, res, next) {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) throw new AppError(401, 'Please log in to continue.');
  let payload;
  try { payload = jwt.verify(token, env.jwtSecret); }
  catch { throw new AppError(401, 'Your session has expired. Please log in again.'); }
  const u = (await query(`SELECT id,name,email,role,is_active,must_change_password,
    FLOOR(EXTRACT(EPOCH FROM password_changed_at)) AS changed FROM users WHERE id=$1`, [payload.sub])).rows[0];
  if (!u || !u.is_active) throw new AppError(401, 'This account is not active.');
  if (u.changed && payload.iat < Number(u.changed)) throw new AppError(401, 'Password changed. Please log in again.');
  req.user = { id: u.id, name: u.name, 
    email: u.email, role: u.role, mustChangePassword: u.must_change_password };
  next();
}
function requirePasswordChanged(req, res, next) {
  if (req.user.mustChangePassword) return next(new AppError(403, 'Set your own password before continuing.', 'PASSWORD_CHANGE_REQUIRED'));
  next();
}
module.exports = { authenticate, requirePasswordChanged };
