// Runs the whole flow. The server must be running. Creates TEST data.
const env = require('../config/env');
const { query, pool } = require('../config/db');
const { hashPassword } = require('../utils/password');
const BASE = `http://localhost:${env.port}/api`;

async function call(label, method, url, token, body) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json',
    ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`FAIL ${label}: ${r.status} ${data.message}`);
  console.log(`PASS ${label}`);
  return data;
}

(async () => {
  const login = (email, password) => call(`login ${email}`, 'POST', '/auth/login', null, { email, password });
  const admin = (await login(process.env.SEED_ADMIN_EMAIL || 'admin@example.com', process.env.SEED_ADMIN_PASSWORD)).token;
  const dep = (await call('departments', 'GET', '/departments', admin))[0];
  const email = `demo${Date.now()}@example.com`;
  const doc = await call('create doctor', 'POST', '/users', admin, { name: 'Demo Doctor', email, role: 'DOCTOR', departmentId: dep.id });
  await query('UPDATE users SET password_hash=$1, must_change_password=FALSE WHERE id=$2',
    [await hashPassword('Demo#2026pass'), doc.userId]);
  await new Promise((r) => setTimeout(r, 1100)); // token must be newer than the password change
  const day = new Date(new Date().toLocaleDateString('en-CA', { timeZone: env.timeZone }) + 'T00:00:00Z').getUTCDay();
  await call('schedule', 'PUT', `/doctors/${doc.doctorId}/schedules`, admin, { dayOfWeek: day, startTime: '09:00', endTime: '17:00' });
  const patient = await call('register patient', 'POST', '/patients', admin, { name: 'Demo Patient', phone: '9000000000' });
  const booked = await call('issue token', 'POST', '/tokens', admin, { patientId: patient.id, doctorId: doc.doctorId });
  await call('check in', 'PATCH', `/tokens/${booked.tokenId}/arrive`, admin);
  const dr = (await login(email, 'Demo#2026pass')).token;
  await call('call patient', 'PATCH', `/queue/${doc.doctorId}/call`, dr);
  await call('start', 'PATCH', `/tokens/${booked.tokenId}/status`, dr, { status: 'IN_CONSULTATION' });
  await call('prescription', 'POST', '/consultations', dr, { tokenId: booked.tokenId, diagnosis: 'Test',
    prescriptions: [{ medicine: 'Test medicine' }] });
  await call('report', 'GET', '/reports/summary', admin);
  console.log('All steps passed.');
})().catch((e) => console.error(e.message)).finally(() => pool.end());
