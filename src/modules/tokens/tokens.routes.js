const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/AppError');
const audit = require('../../utils/audit');
const svc = require('./tokenService');

module.exports = ({ router, auth, id, date, z, validate }) => {
  const booking = z.object({ patientId: id, doctorId: id, date, reason: z.string().max(500).optional(),
    addToCalendar: z.boolean().optional() });
  router.post('/appointments', auth('PATIENT', 'RECEPTIONIST', 'ADMIN'), validate(booking), async (req, res) =>
    res.status(201).json(await svc.book(req.user, req.body)));
  router.post('/tokens', auth('RECEPTIONIST', 'ADMIN'), validate(z.object({ patientId: id, doctorId: id })), async (req, res) =>
    res.status(201).json(await svc.book(req.user, { ...req.body, date: svc.today() })));

  router.patch('/appointments/:id/cancel', auth('PATIENT', 'RECEPTIONIST', 'ADMIN'), async (req, res) => {
    const t = await withTransaction(async (c) => {
      const r = (await c.query(`SELECT t.id,t.doctor_id,t.token_date,t.status,a.id AS aid,p.user_id FROM appointments a
        JOIN tokens t ON t.appointment_id=a.id JOIN patients p ON p.id=a.patient_id WHERE a.id=$1 FOR UPDATE OF t`,
        [id.parse(req.params.id)])).rows[0];
      if (!r || (req.user.role === 'PATIENT' && r.user_id !== req.user.id)) throw new AppError(404, 'Appointment not found.');
      if (r.status !== 'WAITING') throw new AppError(409, 'This appointment can no longer be cancelled.');
      await c.query(`UPDATE tokens SET status='CANCELLED' WHERE id=$1`, [r.id]);
      await c.query(`UPDATE appointments SET status='CANCELLED' WHERE id=$1`, [r.aid]);
      return r;
    });
    await svc.refresh(t.doctor_id, t.token_date);
    res.json({ message: 'Appointment cancelled.' });
  });

  // Doctors may only work on their own queue
  async function own(user, doctorId) {
    if (user.role === 'DOCTOR' && !(await query('SELECT 1 FROM doctors WHERE id=$1 AND user_id=$2', [doctorId, user.id])).rowCount)
      throw new AppError(403, 'This is not your queue.');
    return doctorId;
  }
  async function load(req) {
    const t = (await query('SELECT * FROM tokens WHERE id=$1', [id.parse(req.params.id)])).rows[0];
    if (!t) throw new AppError(404, 'Token not found.');
    await own(req.user, t.doctor_id);
    return t;
  }
  const done = async (res, t) => { await svc.refresh(t.doctor_id, t.token_date); res.json({ message: 'Updated.', tokenId: t.id }); };
  const STAFF = ['DOCTOR', 'RECEPTIONIST', 'ADMIN'];

  router.get('/queue/track/:code', async (req, res) => {
    const t = (await query('SELECT id,doctor_id,token_date,token_number,status FROM tokens WHERE track_code=$1', [req.params.code])).rows[0];
    if (!t) throw new AppError(404, 'Token not found.');
    const q = await svc.getQueue(t.doctor_id, t.token_date);
    const me = q.tokens.find((x) => x.id === t.id);
    res.json({ tokenNumber: t.token_number, status: t.status, doctorId: t.doctor_id, date: t.token_date,
      position: me?.position, waitMinutes: me?.wait, paused: q.paused });
  });
  router.get('/queue/:doctorId', auth(...STAFF), async (req, res) => {
    const q = await svc.getQueue(await own(req.user, id.parse(req.params.doctorId)));
    res.json({ ...q, tokens: q.tokens.map(({ track_code, email, ...t }) => t) });
  });

  router.patch('/queue/:doctorId/call', auth('DOCTOR'), async (req, res) => {
    const doctorId = await own(req.user, id.parse(req.params.doctorId));
    const t = await withTransaction(async (c) => {
      await c.query('SELECT 1 FROM doctors WHERE id=$1 FOR UPDATE', [doctorId]);
      const day = [doctorId, svc.today()];
      if ((await c.query('SELECT 1 FROM doctor_queue_state WHERE doctor_id=$1 AND queue_date=$2 AND is_paused', day)).rowCount)
        throw new AppError(409, 'Resume the queue first.');
      if ((await c.query(`SELECT 1 FROM tokens WHERE doctor_id=$1 AND token_date=$2 AND status IN ('CALLED','IN_CONSULTATION')`, day)).rowCount)
        throw new AppError(409, 'Finish or skip the current patient first.');
      const next = (await c.query(`UPDATE tokens SET status='CALLED', called_at=NOW() WHERE id=(SELECT id FROM tokens
        WHERE doctor_id=$1 AND token_date=$2 AND status='WAITING' ORDER BY (priority<>'EMERGENCY'), sort_order LIMIT 1
        FOR UPDATE) RETURNING *`, day)).rows[0];
      if (!next) throw new AppError(404, 'No patients are waiting.');
      return next;
    });
    const p = (await query('SELECT p.email FROM appointments a JOIN patients p ON p.id=a.patient_id WHERE a.id=$1', [t.appointment_id])).rows[0];
    svc.mail({ to: p.email, subject: 'You are being called', text: `Token ${t.token_number}: please go to the doctor now.` });
    await done(res, t);
  });

  const NEXT = { WAITING: ['SKIPPED', 'CANCELLED'], CALLED: ['IN_CONSULTATION', 'SKIPPED'], IN_CONSULTATION: ['COMPLETED'] };
  router.patch('/tokens/:id/status', auth('DOCTOR'), validate(z.object({
    status: z.enum(['IN_CONSULTATION', 'COMPLETED', 'SKIPPED', 'CANCELLED']) })), async (req, res) => {
    const t = await load(req), s = req.body.status;
    const r = NEXT[t.status]?.includes(s) && await query(`UPDATE tokens SET status=$1::varchar,
      started_at=CASE WHEN $1='IN_CONSULTATION' THEN NOW() ELSE started_at END,
      completed_at=CASE WHEN $1='COMPLETED' THEN NOW() ELSE completed_at END WHERE id=$2 AND status=$3`, [s, t.id, t.status]);
    if (!r?.rowCount) throw new AppError(409, `Cannot change ${t.status} to ${s}.`);
    if (s !== 'IN_CONSULTATION') await query('UPDATE appointments SET status=$1 WHERE id=$2', [s, t.appointment_id]);
    await done(res, t);
  });

  router.patch('/tokens/:id/emergency', auth(...STAFF), validate(z.object({ reason: z.string().trim().min(3).max(500) })), async (req, res) => {
    const t = await load(req);
    const r = await query(`UPDATE tokens SET priority='EMERGENCY', priority_reason=$1, priority_set_by=$2
      WHERE id=$3 AND status='WAITING'`, [req.body.reason, req.user.id, t.id]);
    if (!r.rowCount) throw new AppError(409, 'Only a waiting token can be prioritised.');
    await audit(req.user.id, 'TOKEN_EMERGENCY', 'token', t.id, req.body);
    await done(res, t);
  });

  // Late patient: move behind the next 3 waiting tokens
  router.patch('/tokens/:id/late', auth('RECEPTIONIST', 'ADMIN'), async (req, res) => {
    const t = await load(req);
    const { rows } = await query(`SELECT sort_order FROM tokens WHERE doctor_id=$1 AND token_date=$2 AND status='WAITING'
      AND sort_order>$3 ORDER BY sort_order LIMIT 3`, [t.doctor_id, t.token_date, t.sort_order]);
    if (t.status !== 'WAITING' || !rows.length) throw new AppError(409, 'This token cannot be moved back.');
    await query('UPDATE tokens SET sort_order=$1 WHERE id=$2', [Number(rows.at(-1).sort_order) + 0.001, t.id]);
    await audit(req.user.id, 'TOKEN_LATE', 'token', t.id);
    await done(res, t);
  });

  for (const action of ['pause', 'resume']) {
    router.patch(`/queue/:doctorId/${action}`, auth('DOCTOR'), async (req, res) => {
      const doctorId = await own(req.user, id.parse(req.params.doctorId));
      await query(`INSERT INTO doctor_queue_state VALUES ($1,$2,$3,$4) ON CONFLICT (doctor_id,queue_date)
        DO UPDATE SET is_paused=$3, pause_reason=$4`, [doctorId, svc.today(), action === 'pause', req.body?.reason || null]);
      await svc.refresh(doctorId, svc.today());
      res.json({ message: `Queue ${action}d.` });
    });
  }
};
