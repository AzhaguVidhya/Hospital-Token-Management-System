const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/AppError');
const audit = require('../../utils/audit');
const svc = require('../tokens/tokenService');

module.exports = ({ router, auth, id, date, z, validate }) => {
  const text = z.string().max(4000).optional(), short = z.string().max(60).optional();
  const schema = z.object({ tokenId: id, symptoms: text, diagnosis: text, notes: text, followUpDate: date.optional(),
    prescriptions: z.array(z.object({ medicine: z.string().trim().min(1).max(150), dosage: short, frequency: short, duration: short })).default([]) });

  router.post('/consultations', auth('DOCTOR'), validate(schema), async (req, res) => {
    const b = req.body;
    const out = await withTransaction(async (c) => {
      const t = (await c.query(`SELECT t.*, a.patient_id FROM tokens t JOIN appointments a ON a.id=t.appointment_id
        JOIN doctors d ON d.id=t.doctor_id WHERE t.id=$1 AND d.user_id=$2 FOR UPDATE OF t`, [b.tokenId, req.user.id])).rows[0];
      if (!t || t.status !== 'IN_CONSULTATION') throw new AppError(409, 'Start the consultation first.');
      const k = (await c.query(`INSERT INTO consultations (token_id,patient_id,doctor_id,symptoms,diagnosis,notes,follow_up_date)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [t.id, t.patient_id, t.doctor_id, b.symptoms, b.diagnosis, b.notes, b.followUpDate])).rows[0];
      for (const p of b.prescriptions)
        await c.query('INSERT INTO prescriptions (consultation_id,medicine,dosage,frequency,duration) VALUES ($1,$2,$3,$4,$5)',
          [k.id, p.medicine, p.dosage, p.frequency, p.duration]);
      await c.query(`UPDATE tokens SET status='COMPLETED', completed_at=NOW() WHERE id=$1`, [t.id]);
      await c.query(`UPDATE appointments SET status='COMPLETED' WHERE id=$1`, [t.appointment_id]);
      return { id: k.id, t };
    });
    await audit(req.user.id, 'CONSULTATION_SAVED', 'consultation', out.id);
    await svc.refresh(out.t.doctor_id, out.t.token_date);
    res.status(201).json({ id: out.id });
  });

  const records = (where, v) => query(`SELECT c.id, c.patient_id, p.name AS patient, u.name AS doctor, c.created_at,
      c.symptoms, c.diagnosis, c.notes, c.follow_up_date,
      COALESCE((SELECT json_agg(r ORDER BY r.id) FROM prescriptions r WHERE r.consultation_id=c.id), '[]') AS prescriptions
    FROM consultations c JOIN patients p ON p.id=c.patient_id JOIN doctors d ON d.id=c.doctor_id
    JOIN users u ON u.id=d.user_id WHERE ${where}=$1 ORDER BY c.created_at DESC`, [v]);

  router.get('/patients/:id/records', auth('DOCTOR', 'ADMIN'), async (req, res) => {
    const pid = id.parse(req.params.id);
    await audit(req.user.id, 'RECORDS_VIEWED', 'patient', pid);
    res.json((await records('c.patient_id', pid)).rows);
  });
  router.get('/me/records', auth('PATIENT'), async (req, res) => res.json((await records('p.user_id', req.user.id)).rows));
  router.get('/me/prescriptions', auth('PATIENT'), async (req, res) => res.json(
    (await records('p.user_id', req.user.id)).rows.map(({ id, patient, doctor, created_at, prescriptions }) =>
      ({ id, patient, doctor, created_at, prescriptions }))));
  router.get('/me/appointments', auth('PATIENT'), async (req, res) => res.json((await query(
    `SELECT a.id, p.name AS patient, u.name AS doctor, a.appointment_date, a.status, t.token_number, t.track_code
     FROM appointments a JOIN patients p ON p.id=a.patient_id JOIN tokens t ON t.appointment_id=a.id
     JOIN doctors d ON d.id=a.doctor_id JOIN users u ON u.id=d.user_id
     WHERE p.user_id=$1 ORDER BY a.appointment_date DESC`, [req.user.id])).rows));

  router.get('/reports/daily', auth('ADMIN'), async (req, res) => res.json((await query(
    `SELECT doctor_id, COUNT(*)::int AS patients, COUNT(*) FILTER (WHERE priority='EMERGENCY')::int AS emergencies,
       ROUND(AVG(EXTRACT(EPOCH FROM called_at - ((token_date + s.start_time) AT TIME ZONE $2))/60)) AS avg_minutes_from_session_start
     FROM tokens t LEFT JOIN LATERAL (SELECT start_time FROM doctor_schedules x WHERE x.doctor_id=t.doctor_id
       AND x.day_of_week=EXTRACT(DOW FROM t.token_date)) s ON TRUE
     WHERE token_date=$1 AND status<>'CANCELLED' GROUP BY doctor_id`,
    [req.query.date ? date.parse(req.query.date) : svc.today(), process.env.HOSPITAL_TZ || 'Asia/Kolkata'])).rows));
};
