const validate = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body);
  if (!result.success) return next(result.error);
  req.body = result.data; // cleaned version (trimmed, lowercased)
  next();
};

module.exports = validate;