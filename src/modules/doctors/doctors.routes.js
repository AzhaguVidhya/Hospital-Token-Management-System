const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/AppError');
const audit = require('../../utils/audit');
const { hashPassword, generateTempPassword } = require('../../utils/password');
const { sendTemporaryPassword } = require('../notify/emailService');
const svc = require('../tokens/tokenService');

module.exports = ({ router, auth, id, date, z, validate }) => {
  const staff = z.object({ name: z.string().trim().min(2), email: z.string().trim().toLowerCase().email(),
    role: z.enum(['DOCTOR', 'RECEPTIONIST']), departmentId: id.optional(), specialization: z.string().optional(),
    avgConsultMinutes: id.default(10) }).refine((v) => v.role !== 'DOCTOR' || v.departmentId, 'Choose a department.');

  router.post('/users', auth('ADMIN'), validate(staff), async (req, res) => {
    const b = req.body, temp = generateTempPassword(), hash = await hashPassword(temp);
    const out = await withTransaction(async (c) => {
      if ((await c.query('SELECT 1 FROM users WHERE LOWER(email)=$1', [b.email])).rowCount)
        throw new AppError(409, 'This email already has an account.');
      const u = (await c.query('INSERT INTO users (name,email,password_hash,role) VALUES ($1,$2,$3,$4) RETURNING id',
        [b.name, b.email, hash, b.role])).rows[0];
      const d = b.role === 'DOCTOR' ? (await c.query(
        'INSERT INTO doctors (user_id,department_id,specialization,avg_consult_minutes) VALUES ($1,$2,$3,$4) RETURNING id',
        [u.id, b.departmentId, b.specialization || null, b.avgConsultMinutes])).rows[0] : null;
      await sendTemporaryPassword({ to: b.email, name: b.name, tempPassword: temp });
      return { userId: u.id, doctorId: d?.id };
    });
    await audit(req.user.id, 'STAFF_CREATED', 'user', out.userId);
    res.status(201).json(out);
  });

  router.get('/doctors', auth(), async (req, res) => {
    const dep = req.query.departmentId ? id.parse(req.query.departmentId) : null;
    res.json((await query(`SELECT d.id, u.name, d.department_id, d.specialization, d.consultation_fee FROM doctors d
      JOIN users u ON u.id=d.user_id WHERE u.is_active AND ($1::int IS NULL OR d.department_id=$1) ORDER BY u.name`, [dep])).rows);
  });

  const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
  router.put('/doctors/:id/schedules', auth('ADMIN'), validate(z.object({ dayOfWeek: z.number().int().min(0).max(6),
    startTime: time, endTime: time, maxTokens: id.default(30) })), async (req, res) => {
    const b = req.body;
    await query(`INSERT INTO doctor_schedules (doctor_id,day_of_week,start_time,end_time,max_tokens) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (doctor_id,day_of_week) DO UPDATE SET start_time=$3, end_time=$4, max_tokens=$5`,
      [id.parse(req.params.id), b.dayOfWeek, b.startTime, b.endTime, b.maxTokens]);
    res.json({ message: 'Schedule saved.' });
  });

  router.get('/doctors/:id/availability', auth(), async (req, res) => {
    const doctorId = id.parse(req.params.id), from = date.parse(req.query.from), to = date.parse(req.query.to);
    const days = [];
    for (let d = new Date(from), n = 0; d <= new Date(to) && n < 31; d.setUTCDate(d.getUTCDate() + 1), n++) {
      const day = d.toISOString().slice(0, 10), i = await svc.dayInfo({ query }, doctorId, day);
      if (i) days.push({ date: day, start: i.start_time, end: i.end_time,
        remaining: i.on_leave || day < svc.today() ? 0 : Math.max(0, i.max_tokens - i.issued) });
    }
    res.json(days);
  });

  router.post('/doctors/:id/leaves', auth('ADMIN', 'DOCTOR'), validate(z.object({ date, reason: z.string().max(300).optional() })),
    async (req, res) => {
      const doctorId = id.parse(req.params.id);
      if (req.user.role === 'DOCTOR' && !(await query('SELECT 1 FROM doctors WHERE id=$1 AND user_id=$2', [doctorId, req.user.id])).rowCount)
        throw new AppError(403, 'You can only mark your own leave.');
      const emails = await withTransaction(async (c) => {
        // Same lock as booking, so nobody can book while the leave is being saved
        await c.query(`INSERT INTO token_counters VALUES ($1,$2,0) ON CONFLICT (doctor_id,token_date)
          DO UPDATE SET last_number=token_counters.last_number`, [doctorId, req.body.date]);
        await c.query(`INSERT INTO doctor_leaves (doctor_id,leave_date,reason) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
          [doctorId, req.body.date, req.body.reason || null]);
        const r = await c.query(`UPDATE appointments a SET status='CANCELLED' FROM patients p WHERE p.id=a.patient_id
          AND a.doctor_id=$1 AND a.appointment_date=$2 AND a.status='BOOKED' RETURNING a.id, p.email`, [doctorId, req.body.date]);
        await c.query(`UPDATE tokens SET status='CANCELLED' WHERE appointment_id = ANY($1) AND status='WAITING'`, [r.rows.map((x) => x.id)]);
        return r.rows.map((x) => x.email);
      });
      emails.forEach((to) => svc.mail({ to, subject: 'Your appointment was cancelled',
        text: `The doctor is unavailable on ${req.body.date}. Please book another date in the patient portal.` }));
      await audit(req.user.id, 'DOCTOR_LEAVE', 'doctor', doctorId, req.body);
      await svc.refresh(doctorId, req.body.date);
      res.json({ cancelled: emails.length });
    });
};
