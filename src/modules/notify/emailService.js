const nodemailer = require('nodemailer');
const env = require('../../config/env');
const { query } = require('../../config/db');
const AppError = require('../../utils/AppError');

// Tamil users get a Tamil line above the English details
const TAMIL = [['Booking confirmed', 'உங்கள் முன்பதிவு உறுதி செய்யப்பட்டது'], ['Your turn is near', 'உங்கள் முறை நெருங்குகிறது'],
  ['You are being called', 'மருத்துவர் உங்களை அழைக்கிறார்'], ['Your appointment was cancelled', 'உங்கள் சந்திப்பு ரத்து செய்யப்பட்டது'],
  ['Follow-up reminder', 'மறுபரிசோதனை நினைவூட்டல்'], ['Reset your hospital', 'கடவுச்சொல்லை மீட்டமைக்கவும்']];

let transporter;
const getTransporter = () => (transporter ||= nodemailer.createTransport({ host: env.email.host, port: env.email.port,
  secure: env.email.secure, auth: env.email.user ? { user: env.email.user, pass: env.email.pass } : undefined }));
const log = (to, subject, status) => query('INSERT INTO notifications (email,subject,status) VALUES ($1,$2,$3)', [to, subject, status])
  .catch((e) => console.error('Notification log failed:', e.message));

async function sendMail({ to, subject, text }) {
  const u = (await query('SELECT preferred_language AS lang FROM users WHERE LOWER(email)=LOWER($1)', [to])).rows[0];
  const ta = u?.lang === 'ta' && TAMIL.find(([en]) => subject.startsWith(en));
  if (ta) { text = `${ta[1]}\n\n${text}`; subject = `${ta[1]} / ${subject}`; }
  try {
    if (env.email.mode === 'console') console.log(`\n--- EMAIL (console mode) ---\nTo: ${to}\nSubject: ${subject}\n\n${text}\n---\n`);
    else await getTransporter().sendMail({ from: env.email.from, to, subject, text });
    await log(to, subject, 'SENT');
  } catch (err) {
    console.error('Email failed:', err.message);
    await log(to, subject, 'FAILED');
    throw new AppError(502, 'We could not send the email. Please try again in a few minutes.');
  }
}
const sendTemporaryPassword = ({ to, name, tempPassword }) => sendMail({ to, subject: 'Your hospital account: temporary password',
  text: `Hello ${name},\n\nEmail: ${to}\nTemporary password: ${tempPassword}\n\nLog in at ${env.frontendUrl}/login and choose your own password.` });
const sendPasswordReset = ({ to, name, resetUrl, minutes }) => sendMail({ to, subject: 'Reset your hospital account password',
  text: `Hello ${name},\n\nThis link works once and expires in ${minutes} minutes:\n${resetUrl}\n\nIf you did not ask for this, ignore this email.` });
module.exports = { sendMail, sendTemporaryPassword, sendPasswordReset };
