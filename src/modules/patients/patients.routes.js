const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/AppError');
const { hashPassword, generateTempPassword } = require('../../utils/password');
const { sendTemporaryPassword } = require('../notify/emailService');

module.exports = ({ router, auth, date, z, validate }) => {
  const profile = z.object({ name: z.string().trim().min(2).max(120), phone: z.string().trim().min(7).max(20).optional(),
    dob: date.optional(), gender: z.enum(['MALE', 'FEMALE', 'OTHER']).optional(), address: z.string().max(500).optional(),
    bloodGroup: z.string().max(5).optional(), allergies: z.string().max(1000).optional(),
    email: z.string().trim().toLowerCase().email().optional(), relationship: z.string().max(20).default('SELF') });
  const insert = async (db, b, userId, by) => (await db.query(
    `INSERT INTO patients (user_id,relationship,name,dob,gender,phone,email,address,blood_group,allergies,created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, mrn, name`,
    [userId, b.relationship, b.name, b.dob, b.gender, b.phone, b.email, b.address, b.bloodGroup, b.allergies, by])).rows[0];

  router.post('/patients', auth('RECEPTIONIST', 'ADMIN'), validate(profile), async (req, res) => {
    const b = req.body, temp = generateTempPassword(), hash = b.email && await hashPassword(temp);
    res.status(201).json(await withTransaction(async (c) => {
      let userId = null;
      if (b.email) {
        if ((await c.query('SELECT 1 FROM users WHERE LOWER(email)=$1', [b.email])).rowCount)
          throw new AppError(409, 'This email already has an account.');
        userId = (await c.query(`INSERT INTO users (name,email,password_hash,role) VALUES ($1,$2,$3,'PATIENT') RETURNING id`,
          [b.name, b.email, hash])).rows[0].id;
      }
      const p = await insert(c, b, userId, req.user.id);
      if (b.email) await sendTemporaryPassword({ to: b.email, name: b.name, tempPassword: temp });
      return p;
    }));
  });

  router.get('/patients', auth('RECEPTIONIST', 'DOCTOR', 'ADMIN'), async (req, res) => {
    const s = `%${String(req.query.search || '').trim()}%`;
    res.json((await query(`SELECT id,mrn,name,phone,email,dob FROM patients
      WHERE name ILIKE $1 OR phone ILIKE $1 OR mrn ILIKE $1 OR email ILIKE $1 ORDER BY name LIMIT 50`, [s])).rows);
  });

  router.get('/me/family', auth('PATIENT'), async (req, res) => {
    res.json((await query('SELECT id,mrn,name,relationship,dob,gender FROM patients WHERE user_id=$1 ORDER BY id', [req.user.id])).rows);
  });
  router.post('/me/family', auth('PATIENT'), validate(profile), async (req, res) => {
    res.status(201).json(await insert({ query }, { ...req.body, email: req.user.email }, req.user.id, req.user.id));
  });
};
