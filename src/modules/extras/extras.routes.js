const fs = require('fs');
const path = require('path');
const multer = require('multer');
const PDFDocument = require('pdfkit');
const env = require('../../config/env');
const { query } = require('../../config/db');
const AppError = require('../../utils/AppError');
const audit = require('../../utils/audit');
const svc = require('../tokens/tokenService');

const dir = path.join(__dirname, '../../../uploads');
fs.mkdirSync(dir, { recursive: true });
const upload = multer({ dest: dir, limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, f, cb) => cb(null, ['application/pdf', 'image/png', 'image/jpeg'].includes(f.mimetype)) });

// Follow-up reminders: checked at startup and every hour, sent the day before
async function remind() {
  const d = new Date(`${svc.today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  const { rows } = await query(`UPDATE consultations c SET followup_reminder_sent=TRUE FROM patients p
    WHERE p.id=c.patient_id AND c.follow_up_date=$1 AND NOT c.followup_reminder_sent RETURNING p.email, p.name`,
    [d.toISOString().slice(0, 10)]);
  rows.forEach((r) => svc.mail({ to: r.email, subject: 'Follow-up reminder',
    text: `Hello ${r.name}, your follow-up is due tomorrow. Book it at ${env.frontendUrl}` }));
}
const run = () => remind().catch((e) => console.error('Reminder failed:', e.message));
run();
setInterval(run, 60 * 60 * 1000).unref();

module.exports = ({ router, auth, id, date, z, validate }) => {
  const FRONT = ['RECEPTIONIST', 'ADMIN'];
  const must = (r, what = 'Record') => { if (!r.rowCount) throw new AppError(404, `${what} not found.`); return r.rows[0]; };
  async function appointment(req) {
    const a = must(await query(`SELECT a.*, t.status AS token_status, t.token_number, p.user_id, u.name AS doctor, s.start_time,
      d.avg_consult_minutes FROM appointments a JOIN tokens t ON t.appointment_id=a.id JOIN patients p ON p.id=a.patient_id
      JOIN doctors d ON d.id=a.doctor_id JOIN users u ON u.id=d.user_id
      LEFT JOIN doctor_schedules s ON s.doctor_id=d.id AND s.day_of_week=EXTRACT(DOW FROM a.appointment_date)
      WHERE a.id=$1`, [id.parse(req.params.id)]), 'Appointment');
    if (req.user.role === 'PATIENT' && a.user_id !== req.user.id) throw new AppError(404, 'Appointment not found.');
    return a;
  }

  router.get('/doctors/:id/next-dates', auth(), async (req, res) => {
    const doctorId = id.parse(req.params.id), out = [], d = new Date(`${svc.today()}T00:00:00Z`);
    for (let n = 0; n < 45 && out.length < 5; n++, d.setUTCDate(d.getUTCDate() + 1)) {
      const day = d.toISOString().slice(0, 10), i = await svc.dayInfo({ query }, doctorId, day);
      if (i && !i.on_leave && i.issued < i.max_tokens) out.push({ date: day, remaining: i.max_tokens - i.issued });
    }
    res.json(out);
  });

  router.patch('/appointments/:id/reschedule', auth('PATIENT', ...FRONT), validate(z.object({ date })), async (req, res) => {
    const a = await appointment(req);
    if (a.token_status !== 'WAITING') throw new AppError(409, 'This appointment cannot be rescheduled.');
    // Book the new date first, so a full day leaves the old booking untouched
    const booked = await svc.book(req.user, { patientId: a.patient_id, doctorId: a.doctor_id, date: req.body.date, reason: a.reason });
    await query(`UPDATE tokens SET status='CANCELLED' WHERE appointment_id=$1`, [a.id]);
    await query(`UPDATE appointments SET status='CANCELLED' WHERE id=$1`, [a.id]);
    await svc.refresh(a.doctor_id, a.appointment_date);
    res.json(booked);
  });

  router.get('/appointments/:id/calendar', auth('PATIENT', ...FRONT), async (req, res) => {
    const a = await appointment(req);
    if (!a.start_time) throw new AppError(409, 'No schedule for that day.');
    const [h, m] = a.start_time.split(':').map(Number);
    const mins = h * 60 + m + (a.token_number - 1) * a.avg_consult_minutes;
    const p = (x) => String(x).padStart(2, '0');
    const start = `${a.appointment_date.replace(/-/g, '')}T${p(Math.floor(mins / 60) % 24)}${p(mins % 60)}00`;
    res.type('text/calendar').attachment('appointment.ics').send(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HMS//EN',
      'BEGIN:VEVENT', `UID:appointment-${a.id}@hms`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d{3}/g, '')}`,
      `DTSTART;TZID=${env.timeZone}:${start}`, `DURATION:PT${a.avg_consult_minutes}M`,
      `SUMMARY:Appointment with Dr. ${a.doctor}`, 'BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY',
      'DESCRIPTION:Appointment reminder', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'));
  });

  router.patch('/tokens/:id/arrive', auth(...FRONT), async (req, res) => {
    must(await query(`UPDATE tokens SET arrived_at=COALESCE(arrived_at,NOW()) WHERE id=$1 AND status='WAITING' RETURNING id`,
      [id.parse(req.params.id)]), 'Waiting token');
    res.json({ message: 'Checked in.' });
  });

  async function consultation(req) {
    const c = must(await query(`SELECT c.*, p.name AS patient, p.user_id, u.name AS doctor, d.user_id AS doctor_user
      FROM consultations c JOIN patients p ON p.id=c.patient_id JOIN doctors d ON d.id=c.doctor_id
      JOIN users u ON u.id=d.user_id WHERE c.id=$1`, [id.parse(req.params.id)]), 'Consultation');
    if (req.user.role === 'PATIENT' && c.user_id !== req.user.id) throw new AppError(404, 'Consultation not found.');
    return c;
  }

  router.get('/prescriptions/:id/pdf', auth('PATIENT', 'DOCTOR'), async (req, res) => {
    const c = await consultation(req);
    const { rows } = await query('SELECT * FROM prescriptions WHERE consultation_id=$1 ORDER BY id', [c.id]);
    const doc = new PDFDocument();
    res.type('application/pdf').attachment(`prescription-${c.id}.pdf`);
    doc.pipe(res);
    doc.fontSize(18).text('Prescription').moveDown();
    doc.fontSize(11).text(`Patient: ${c.patient}\nDoctor: Dr. ${c.doctor}\nDate: ${c.created_at.toLocaleDateString('en-IN')}`).moveDown();
    rows.forEach((r, i) => doc.text(`${i + 1}. ${[r.medicine, r.dosage, r.frequency, r.duration].filter(Boolean).join(' | ')}`));
    doc.end();
  });

  router.post('/consultations/:id/attachments', auth('DOCTOR'), upload.single('file'), async (req, res) => {
    if (!req.file) throw new AppError(400, 'Upload a PDF, PNG or JPG file up to 5 MB.');
    const c = await consultation(req);
    if (c.doctor_user !== req.user.id) throw new AppError(403, 'This is not your consultation.');
    res.status(201).json((await query('INSERT INTO attachments (consultation_id,file_name,stored_name) VALUES ($1,$2,$3) RETURNING id',
      [c.id, req.file.originalname, req.file.filename])).rows[0]);
  });
  router.get('/attachments/:id', auth('PATIENT', 'DOCTOR'), async (req, res) => {
    const f = must(await query(`SELECT f.*, p.user_id FROM attachments f JOIN consultations c ON c.id=f.consultation_id
      JOIN patients p ON p.id=c.patient_id WHERE f.id=$1`, [id.parse(req.params.id)]), 'File');
    if (req.user.role === 'PATIENT' && f.user_id !== req.user.id) throw new AppError(404, 'File not found.');
    res.download(path.join(dir, f.stored_name), f.file_name);
  });

  router.patch('/departments/:id', auth('ADMIN'), validate(z.object({ name: z.string().trim().min(2).max(100) })), async (req, res) => {
    res.json(must(await query('UPDATE departments SET name=$1 WHERE id=$2 RETURNING *', [req.body.name, id.parse(req.params.id)])));
  });
  router.delete('/departments/:id', auth('ADMIN'), async (req, res) => {
    const d = id.parse(req.params.id);
    if ((await query('SELECT 1 FROM doctors WHERE department_id=$1', [d])).rowCount)
      throw new AppError(409, 'Move the doctors out of this department first.');
    must(await query('DELETE FROM departments WHERE id=$1 RETURNING id', [d]));
    res.json({ message: 'Deleted.' });
  });
  router.patch('/doctors/:id', auth('ADMIN'), validate(z.object({ departmentId: id.optional(), specialization: z.string().max(100).optional(),
    consultationFee: z.number().min(0).optional(), avgConsultMinutes: id.optional() })), async (req, res) => {
    const b = req.body;
    res.json(must(await query(`UPDATE doctors SET department_id=COALESCE($1,department_id), specialization=COALESCE($2,specialization),
      consultation_fee=COALESCE($3,consultation_fee), avg_consult_minutes=COALESCE($4,avg_consult_minutes) WHERE id=$5 RETURNING *`,
      [b.departmentId, b.specialization, b.consultationFee, b.avgConsultMinutes, id.parse(req.params.id)])));
  });
  router.delete('/doctors/:id/schedules/:day', auth('ADMIN'), async (req, res) => {
    must(await query('DELETE FROM doctor_schedules WHERE doctor_id=$1 AND day_of_week=$2 RETURNING id',
      [id.parse(req.params.id), z.coerce.number().int().min(0).max(6).parse(req.params.day)]), 'Schedule');
    res.json({ message: 'Deleted.' });
  });
  router.patch('/users/:id/active', auth('ADMIN'), validate(z.object({ active: z.boolean() })), async (req, res) => {
    const u = id.parse(req.params.id);
    if (u === req.user.id) throw new AppError(400, 'You cannot deactivate yourself.');
    must(await query('UPDATE users SET is_active=$1 WHERE id=$2 RETURNING id', [req.body.active, u]), 'User');
    await audit(req.user.id, 'USER_ACTIVE', 'user', u, req.body);
    res.json({ message: 'Updated.' });
  });
  router.patch('/patients/:id', auth(...FRONT), validate(z.object({ name: z.string().trim().min(2).optional(),
    phone: z.string().max(20).optional(), address: z.string().max(500).optional(), allergies: z.string().max(1000).optional() })),
    async (req, res) => {
      const b = req.body;
      res.json(must(await query(`UPDATE patients SET name=COALESCE($1,name), phone=COALESCE($2,phone), address=COALESCE($3,address),
        allergies=COALESCE($4,allergies) WHERE id=$5 RETURNING id,mrn,name,phone`,
        [b.name, b.phone, b.address, b.allergies, id.parse(req.params.id)]), 'Patient'));
    });
  router.patch('/me/language', auth(), validate(z.object({ language: z.enum(['en', 'ta']) })), async (req, res) => {
    await query('UPDATE users SET preferred_language=$1 WHERE id=$2', [req.body.language, req.user.id]);
    res.json({ message: 'Saved.' });
  });

  router.get('/reports/summary', auth('ADMIN'), async (req, res) => {
    const day = req.query.date ? date.parse(req.query.date) : svc.today();
    res.json((await query(`SELECT u.name AS doctor, COUNT(*)::int AS tokens,
      COUNT(*) FILTER (WHERE t.status='COMPLETED')::int AS completed,
      COUNT(*) FILTER (WHERE t.priority='EMERGENCY')::int AS emergencies,
      ROUND(AVG(EXTRACT(EPOCH FROM t.called_at-t.arrived_at)/60)) AS avg_wait_minutes
      FROM tokens t JOIN doctors d ON d.id=t.doctor_id JOIN users u ON u.id=d.user_id
      WHERE t.token_date=$1 AND t.status<>'CANCELLED' GROUP BY d.id, u.name`, [day])).rows);
  });
  router.get('/audit-logs', auth('ADMIN'), async (req, res) => {
    res.json((await query('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200')).rows);
  });
};
