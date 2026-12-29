require('dotenv').config();

const required = ['DATABASE_URL', 'JWT_SECRET'];
for (const key of required) {
  if (!process.env[key]) {
    console.error(`Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

module.exports = {
  port: Number(process.env.PORT) || 5000,
  databaseUrl: process.env.DATABASE_URL,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h', 
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
    email: {
    mode: process.env.EMAIL_MODE || 'console',
    from: process.env.EMAIL_FROM || 'Hospital <no-reply@example.com>',
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    resetTokenMinutes: Number(process.env.RESET_TOKEN_MINUTES) || 30,
  },
};