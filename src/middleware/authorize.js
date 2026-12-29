const AppError = require('../utils/AppError');

// authorize('ADMIN', 'RECEPTIONIST') lets only those roles through.
const authorize = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return next(new AppError(403, 'You do not have permission to do this.'));
  }
  next();
};

module.exports = authorize;