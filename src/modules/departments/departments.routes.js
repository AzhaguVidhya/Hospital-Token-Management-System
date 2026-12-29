const router = require('express').Router();
const { z } = require('zod');
const { query } = require('../../config/db');
const { authenticate, requirePasswordChanged } = require('../../middleware/auth');
const authorize = require('../../middleware/authorize');
const validate = require('../../middleware/validate');
const AppError = require('../../utils/AppError');

// Every route below needs: logged in + own password set
router.use(authenticate, requirePasswordChanged);

// Any logged-in user can list departments
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await query('SELECT id, name FROM departments ORDER BY name');
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// Only an Admin can add one
const createSchema = z.object({ name: z.string().trim().min(2, 'Enter a department name.').max(100) });

router.post('/', authorize('ADMIN'), validate(createSchema), async (req, res, next) => {
  try {
    const { rows } = await query('INSERT INTO departments (name) VALUES ($1) RETURNING id, name', [req.body.name]);
    res.status(201).json(rows[0]);
  } catch (err) {
    next(err.code === '23505' ? new AppError(409, 'This department already exists.') : err);
  }
});

module.exports = router;