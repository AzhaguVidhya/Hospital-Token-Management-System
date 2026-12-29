const router = require('express').Router();
const {rateLimit }= require('express-rate-limit');
const validate = require('../../middleware/validate');
const { authenticate } = require('../../middleware/auth');
const service = require('./auth.service');
const { loginSchema, registerSchema, changePasswordSchema, forgotPasswordSchema, resetPasswordSchema } = require('./auth.validation');

// Max 20 login attempts per 15 minutes from one address (stops password guessing)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many attempts. Please wait a few minutes and try again.' },
});
router.post('/register', loginLimiter, validate(registerSchema), async (req, res, next) => {
  try 
  {
    res.json(await service.registerPatient(req.body));
  } catch (err) {
    next(err);
  }
});
router.post('/login', loginLimiter, validate(loginSchema), async (req, res, next) => {
  try {
    res.json(await service.login(req.body));
  } catch (err) {
    next(err);
  }
});

// Who am I? Needs a valid token.
router.get('/me', authenticate, async (req, res, next) => {
  try {
    res.json(await service.getMe(req.user.id));
  } catch (err) {
    next(err);
  }
});

router.post('/change-password', authenticate, validate(changePasswordSchema), async (req, res, next) => {
  try {
    res.json(await service.changePassword(req.user.id, req.body));
  } catch (err) {
    next(err);
  }
});
router.post('/forgot-password', loginLimiter, validate(forgotPasswordSchema), async (req, res, next) => {
  try {
    res.json(await service.forgotPassword(req.body));
  } catch (err) {
    next(err);
  }
});

router.post('/reset-password', loginLimiter, validate(resetPasswordSchema), async (req, res, next) => {
  try {
    res.json(await service.resetPassword(req.body));
  } catch (err) {
    next(err);
  }
});
module.exports = router;