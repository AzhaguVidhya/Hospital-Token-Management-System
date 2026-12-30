const router = require('express').Router();
const { z } = require('zod');
const { authenticate, requirePasswordChanged } = require('../middleware/auth');
const authorize = require('../middleware/authorize');
const validate = require('../middleware/validate');

const auth = (...roles) => [authenticate, requirePasswordChanged, ...(roles.length ? [authorize(...roles)] : [])];
const id = z.coerce.number().int().positive();
const date = z.iso.date();
const h = { router, auth, id, date, z, validate };
for (const m of ['doctors/doctors', 'patients/patients', 'tokens/tokens', 'consultations/consultations', 'extras/extras', 'extras/more'])
  require(`./${m}.routes`)(h);
module.exports = router;
