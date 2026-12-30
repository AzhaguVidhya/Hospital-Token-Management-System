require('dotenv').config();
for (const key of ['DATABASE_URL', 'JWT_SECRET']) {
  if (!process.env[key]) { console.error(`Missing required environment variable: ${key}`); process.exit(1); }
}
const e = process.env;
module.exports = {
  port: Number(e.PORT) || 5000,
  databaseUrl: e.DATABASE_URL,
  jwtSecret: e.JWT_SECRET,
  jwtExpiresIn: e.JWT_EXPIRES_IN || '8h',
  frontendUrl: e.FRONTEND_URL || 'http://localhost:5173',
  resetTokenMinutes: Number(e.RESET_TOKEN_MINUTES) || 30,
  timeZone: e.HOSPITAL_TZ || 'Asia/Kolkata',
  email: {
    mode: e.EMAIL_MODE || 'console', from: e.EMAIL_FROM || 'Hospital <no-reply@example.com>',
    host: e.SMTP_HOST, port: Number(e.SMTP_PORT) || 587, secure: e.SMTP_SECURE === 'true',
    user: e.SMTP_USER, pass: e.SMTP_PASS,
  },
};
