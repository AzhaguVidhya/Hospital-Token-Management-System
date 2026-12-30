require('../config/env');
const { query, pool } = require('../config/db');
const { hashPassword } = require('../utils/password');

(async () => {
  const email = (process.env.SEED_ADMIN_EMAIL || 'admin@example.com').toLowerCase();
  const hash = await hashPassword(process.env.SEED_ADMIN_PASSWORD);
  const r = await query(
    `UPDATE users SET password_hash = $1, must_change_password = FALSE, is_active = TRUE
     WHERE LOWER(email) = $2 AND role = 'ADMIN'`,
    [hash, email]
  );
  console.log(r.rowCount ? `Password reset for ${email}` : `No admin found for ${email}. Run: npm run seed`);
  await pool.end();
})();