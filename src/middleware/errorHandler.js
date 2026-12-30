const { ZodError } = require('zod');
const AppError = require('../utils/AppError');

function notFound(req, res, next) {
  next(new AppError(404, 'Route not found.'));
}

// Express recognises an error handler by its four parameters
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof ZodError) {
    return res.status(400).json({ message: err.issues[0]?.message || 'Please check the details you entered.' });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json({ message: err.message, code: err.code });
  }
  
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ message: 'The request could not be read.' });
  if (err.code === '23503') return res.status(409).json({ message: 'This item is linked to other records.' });
  if (err.code === '23505') return res.status(409).json({ message: 'This already exists.' });
  console.error(err);
  res.status(500).json({ message: 'Something went wrong on our side. Please try again.' });
}
module.exports = { notFound, errorHandler };