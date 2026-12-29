const nodemailer = require('nodemailer');
const env = require('../../config/env');
const AppError = require('../../utils/AppError');

let transporter;
function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.email.host,
      port: env.email.port,
      secure: env.email.secure,
      auth: env.email.user ? { user: env.email.user, pass: env.email.pass } : undefined,
    });
  }
  return transporter;
}

async function sendMail({ to, subject, text }) {
  if (env.email.mode === 'console') {
    console.log(`\n--- EMAIL (console mode) ---\nTo: ${to}\nSubject: ${subject}\n\n${text}\n----------------------------\n`);
    return;
  }
  try {
    await getTransporter().sendMail({ from: env.email.from, to, subject, text });
  } catch (err) {
    console.error('Email failed:', err.message);
    throw new AppError(502, 'We could not send the email. Please try again in a few minutes.');
  }
}

function sendTemporaryPassword({ to, name, tempPassword }) {
  return sendMail({
    to,
    subject: 'Your hospital account: temporary password',
    text:
`Hello ${name},

An account has been created for you.

Email: ${to}
Temporary password: ${tempPassword}

Log in at ${env.frontendUrl}/login and you will be asked to choose your own password straight away.
If you did not expect this email, you can ignore it.`,
  });
}

function sendPasswordReset({ to, name, resetUrl, minutes }) {
  return sendMail({
    to,
    subject: 'Reset your hospital account password',
    text:
`Hello ${name},

Use this link to choose a new password. It works once and expires in ${minutes} minutes:

${resetUrl}

If you did not ask for this, you can ignore this email. Your password has not changed.`,
  });
}

module.exports = { sendMail, sendTemporaryPassword, sendPasswordReset };