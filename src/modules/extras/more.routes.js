const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const env = require('../../config/env');
const { query } = require('../../config/db');
const AppError = require('../../utils/AppError');
const svc = require('../tokens/tokenService');

// Optional: move patients who have not checked in by their slot time (once only)
async function moveLate() {
  const { rows } = await query(`SELECT t.id, t.doctor_id, t.token_date, t.sort_order FROM tokens t
    JOIN doctors d ON d.id=t.doctor_id
    JOIN doctor_schedules s ON s.doctor_id=d.id AND s.day_of_week=EXTRACT(DOW FROM t.token_date)
    WHERE t.token_date=$1 AND t.status='WAITING' AND t.priority='NORMAL' AND t.arrived_at IS NULL AND t.late_count=0
      AND (t.token_date + s.start_time + (t.token_number-1) * d.avg_consult_minutes * INTERVAL '1 minute') AT TIME ZONE $2 < NOW()
    ORDER BY t.sort_order DESC`, [svc.today(), env.timeZone]);
  for (const t of rows) {
    const next = (await query(`SELECT sort_order FROM tokens WHERE doctor_id=$1 AND token_date=$2 AND status='WAITING'
      AND sort_order>$3 ORDER BY sort_order LIMIT 3`, [t.doctor_id, t.token_date, t.sort_order])).rows;
    if (!next.length) continue;
    await query('UPDATE tokens SET sort_order=$1, late_count=1 WHERE id=$2', [Number(next.at(-1).sort_order) + 0.001, t.id]);
    await svc.refresh(t.doctor_id, t.token_date);
  }
}
if (process.env.AUTO_LATE === 'true') setInterval(() => moveLate().catch((e) => console.error(e.message)), 5 * 60 * 1000).unref();

module.exports = ({ router, auth, id, date }) => {
  const STAFF = ['ADMIN', 'RECEPTIONIST', 'DOCTOR'];
  router.get('/users', auth('ADMIN'), async (req, res) => res.json(
    (await query('SELECT id,name,email,role,is_active FROM users ORDER BY role,name')).rows));
  router.get('/doctors/:id/schedules', auth(), async (req, res) => res.json(
    (await query('SELECT day_of_week,start_time,end_time,max_tokens FROM doctor_schedules WHERE doctor_id=$1 ORDER BY 1', [id.parse(req.params.id)])).rows));
  router.get('/doctors/:id/leaves', auth(...STAFF), async (req, res) => res.json(
    (await query('SELECT id,leave_date,reason FROM doctor_leaves WHERE doctor_id=$1 ORDER BY leave_date', [id.parse(req.params.id)])).rows));
  router.delete('/leaves/:id', auth('ADMIN'), async (req, res) => {
    if (!(await query('DELETE FROM doctor_leaves WHERE id=$1', [id.parse(req.params.id)])).rowCount) throw new AppError(404, 'Leave not found.');
    res.json({ message: 'Leave removed.' });
  });
  router.get('/appointments', auth(...STAFF), async (req, res) => {
    const q = req.query;
    res.json((await query(`SELECT a.id, a.appointment_date, a.status, p.name AS patient, p.mrn, u.name AS doctor,
        t.id AS token_id, t.token_number, t.priority
      FROM appointments a JOIN patients p ON p.id=a.patient_id JOIN tokens t ON t.appointment_id=a.id
      JOIN doctors d ON d.id=a.doctor_id JOIN users u ON u.id=d.user_id
      WHERE a.appointment_date=$1 AND ($2::int IS NULL OR a.doctor_id=$2) AND ($3::text IS NULL OR a.status=$3)
      ORDER BY a.doctor_id, t.sort_order`,
      [q.date ? date.parse(q.date) : svc.today(), q.doctorId ? id.parse(q.doctorId) : null, q.status || null])).rows);
  });
  router.get('/consultations/:id/attachments', auth('DOCTOR', 'PATIENT'), async (req, res) => res.json(
    (await query(`SELECT f.id, f.file_name, f.created_at FROM attachments f JOIN consultations c ON c.id=f.consultation_id
      JOIN patients p ON p.id=c.patient_id WHERE c.id=$1 AND ($2::int IS NULL OR p.user_id=$2) ORDER BY f.id`,
      [id.parse(req.params.id), req.user.role === 'PATIENT' ? req.user.id : null])).rows));

  // Printable token slip with a QR code for live tracking
  router.get('/tokens/:id/slip', auth('ADMIN', 'RECEPTIONIST', 'PATIENT'), async (req, res) => {
    const t = (await query(`SELECT t.token_number, t.token_date, t.track_code, p.name, p.user_id, u.name AS doctor FROM tokens t
      JOIN appointments a ON a.id=t.appointment_id JOIN patients p ON p.id=a.patient_id
      JOIN doctors d ON d.id=t.doctor_id JOIN users u ON u.id=d.user_id WHERE t.id=$1`, [id.parse(req.params.id)])).rows[0];
    if (!t || (req.user.role === 'PATIENT' && t.user_id !== req.user.id)) throw new AppError(404, 'Token not found.');
    const qr = await QRCode.toBuffer(`${env.frontendUrl}/track/${t.track_code}`);
    const doc = new PDFDocument({ size: 'A6' });
    res.type('application/pdf').attachment(`token-${t.token_number}.pdf`);
    doc.pipe(res);
    doc.fontSize(28).text(`Token ${t.token_number}`, { align: 'center' });
    doc.fontSize(11).text(`${t.name}\nDr. ${t.doctor}\n${t.token_date}`, { align: 'center' });
    doc.image(qr, 74, doc.y + 10, { width: 150 });
    doc.end();
  });
};
