const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { query } = require('../config/db');
const AppError = require('../utils/AppError');

async function authenticate(req, res, next) {
  try {
    // The browser sends:  Authorization: Bearer <token>
    const [scheme, token] = (req.headers.authorization || '').split(' ');
    if (scheme !== 'Bearer' || !token) throw new AppError(401, 'Please log in to continue.');

    let payload;
    try {
      payload = jwt.verify(token, env.jwtSecret);
    } catch {
      throw new AppError(401, 'Your session has expired. Please log in again.');
    }

    // Load the user from the database each time, so a deactivated account is blocked immediately
    const { rows } = await query(
      'SELECT id, name, email, role, is_active, must_change_password FROM users WHERE id = $1',
      [payload.sub]
    );
    const user = rows[0];
    if (!user || !user.is_active) throw new AppError(401, 'This account is not active.');

    req.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      mustChangePassword: user.must_change_password,
    };
    next();
  } catch (err) {
    next(err);
  }
}
// Until the temporary password is replaced, protected routes are locked.
function requirePasswordChanged(req, res, next) {
  if (req.user.mustChangePassword) {
    return next(new AppError(403, 'Set your own password before continuing.', 'PASSWORD_CHANGE_REQUIRED'));
  }
  next();
}

module.exports = { authenticate, requirePasswordChanged };
