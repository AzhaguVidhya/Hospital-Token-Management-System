const { types } = require('pg');
const env = require('../../config/env');
const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/AppError');
const { randomToken } = require('../../utils/password');
const { sendMail } = require('../notify/emailService');
const { emitQueue } = require('../../sockets/tokenSocket');

types.setTypeParser(1082, (v) => v); // keep DATE as 'YYYY-MM-DD'
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: env.timeZone });
const weekday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const mail = (m) => m.to && sendMail(m).catch((e) => console.error(e.message));

async function dayInfo(db, doctorId, date) {
  const { rows } = await db.query(
    `SELECT s.start_time, s.end_time, s.max_tokens, d.avg_consult_minutes, dp.name AS department, u.name AS doctor,
       EXISTS(SELECT 1 FROM doctor_leaves l WHERE l.doctor_id=d.id AND l.leave_date=$2) AS on_leave,
       (SELECT COUNT(*)::int FROM tokens t WHERE t.doctor_id=d.id AND t.token_date=$2 AND t.status<>'CANCELLED') AS issued
     FROM doctors d JOIN users u ON u.id=d.user_id JOIN departments dp ON dp.id=d.department_id
     JOIN doctor_schedules s ON s.doctor_id=d.id AND s.day_of_week=$3
     WHERE d.id=$1 AND u.is_active`, [doctorId, date, weekday(date)]);
  return rows[0];
}

async function book(user, { patientId, doctorId, date, reason, addToCalendar }) {
  if (date < today()) throw new AppError(400, 'Choose today or a later date.');
  const result = await withTransaction(async (c) => {
    const p = (await c.query('SELECT * FROM patients WHERE id=$1', [patientId])).rows[0];
    if (!p || (user.role === 'PATIENT' && p.user_id !== user.id)) throw new AppError(404, 'Patient not found.');
    // This upsert locks the counter row, so bookings for one doctor and day run one at a time
    const n = (await c.query(
      `INSERT INTO token_counters VALUES ($1,$2,1) ON CONFLICT (doctor_id, token_date)
       DO UPDATE SET last_number = token_counters.last_number + 1 RETURNING last_number`, [doctorId, date])).rows[0].last_number;
    const day = await dayInfo(c, doctorId, date);
    if (!day || day.on_leave) throw new AppError(409, 'The doctor is not available on this date.');
    if (day.issued >= day.max_tokens) throw new AppError(409, 'This day is fully booked.');
    const dup = await c.query(
      `SELECT 1 FROM appointments WHERE patient_id=$1 AND doctor_id=$2 AND appointment_date=$3 AND status='BOOKED'`,
      [patientId, doctorId, date]);
    if (dup.rowCount) throw new AppError(409, 'This patient already has a booking for that day.');
    const a = (await c.query(
      `INSERT INTO appointments (patient_id,doctor_id,appointment_date,reason,add_to_calendar)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`, [patientId, doctorId, date, reason || null, !!addToCalendar])).rows[0];
    const t = (await c.query(
      `INSERT INTO tokens (appointment_id,doctor_id,token_date,token_number,sort_order,track_code)
       VALUES ($1,$2,$3,$4,$4::int,$5) RETURNING id, track_code`, [a.id, doctorId, date, n, randomToken()])).rows[0];
    const [h, m] = day.start_time.split(':').map(Number);
    const mins = h * 60 + m + (n - 1) * day.avg_consult_minutes;
    const hm = (x) => `${String(Math.floor(x / 60) % 24).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
    return { appointmentId: a.id, tokenId: t.id, token: `${day.department.slice(0, 4).toUpperCase()}-${String(n).padStart(3, '0')}`,
      trackingUrl: `${env.frontendUrl}/track/${t.track_code}`, date, estimatedTime: hm(mins),
      mins, endMins: mins + day.avg_consult_minutes, doctor: day.doctor, email: p.email, name: p.name, hm };
  });
  const { email, name, mins, endMins, hm, ...out } = result;
  const stamp = (x) => `${date.replace(/-/g, '')}T${hm(x).replace(':', '')}00`;
  const cal = addToCalendar ? `\nAdd to Google Calendar: https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: 'TEMPLATE', text: `Appointment with Dr. ${out.doctor}, Token ${out.token}`,
    dates: `${stamp(mins)}/${stamp(endMins)}`, ctz: env.timeZone, details: out.trackingUrl })}` : '';
  mail({ to: email, subject: `Booking confirmed: ${out.token}`,
    text: `Hello ${name},\nDr. ${out.doctor}, ${date}, about ${out.estimatedTime}.\nTrack: ${out.trackingUrl}${cal}` });
  await refresh(doctorId, date);
  return out;
}

async function getQueue(doctorId, date = today()) {
  const { rows } = await query(
    `SELECT t.id, t.token_number, t.status, t.priority, t.track_code, t.notified_approaching,
       p.id AS patient_id, p.name, p.email
     FROM tokens t JOIN appointments a ON a.id=t.appointment_id JOIN patients p ON p.id=a.patient_id
     WHERE t.doctor_id=$1 AND t.token_date=$2 AND t.status IN ('WAITING','CALLED','IN_CONSULTATION')
     ORDER BY (t.status='WAITING'), (t.priority<>'EMERGENCY'), t.sort_order`, [doctorId, date]);
  const avg = (await query(
    `SELECT COALESCE((SELECT AVG(EXTRACT(EPOCH FROM completed_at-started_at))/60 FROM
       (SELECT * FROM tokens WHERE doctor_id=$1 AND token_date=$2 AND status='COMPLETED' AND started_at IS NOT NULL
        ORDER BY completed_at DESC LIMIT 20) x), avg_consult_minutes) AS m FROM doctors WHERE id=$1`,
    [doctorId, date])).rows[0];
  const state = (await query('SELECT is_paused, pause_reason FROM doctor_queue_state WHERE doctor_id=$1 AND queue_date=$2',
    [doctorId, date])).rows[0];
  const busy = rows.filter((r) => r.status !== 'WAITING').length;
  let i = 0;
  const tokens = rows.map((r) => {
    const waiting = r.status === 'WAITING';
    const position = waiting ? ++i : 0;
    return { ...r, position, wait: waiting ? Math.round((position - 1 + busy) * Number(avg?.m || 10)) : 0 };
  });
  return { date, paused: !!state?.is_paused, pauseReason: state?.pause_reason, tokens };
}

async function refresh(doctorId, date) {
  const q = await getQueue(doctorId, date);
  for (const t of q.tokens) {
    await query('UPDATE tokens SET estimated_wait_minutes=$1 WHERE id=$2', [t.wait, t.id]);
    if (date === today() && !q.paused && t.status === 'WAITING' && (t.position <= 3 || t.wait <= 15) && !t.notified_approaching) {
      const claimed = await query('UPDATE tokens SET notified_approaching=TRUE WHERE id=$1 AND NOT notified_approaching', [t.id]);
      if (claimed.rowCount) mail({ to: t.email, subject: 'Your turn is near',
        text: `Token ${t.token_number}: about ${t.wait} minutes. ${env.frontendUrl}/track/${t.track_code}` });
    }
  }
  // Public payload: no names, so the waiting-room screen is safe
  emitQueue(doctorId, date, { paused: q.paused, tokens: q.tokens.map(({ token_number, status, priority, wait }) =>
    ({ token_number, status, priority, wait })) });
}

module.exports = { today, dayInfo, book, getQueue, refresh, mail };
