require('../config/env');
const { query, pool } = require('../config/db');
const { hashPassword } = require('../utils/password');

(async () => {
  const hash = await hashPassword('Doctor#2026');
  const { rows } = await query(
    `UPDATE users SET password_hash = $1, must_change_password = FALSE
     WHERE role = 'DOCTOR' RETURNING email`,
    [hash]
  );
  console.log(rows.length ? rows.map((r) => r.email) : 'No doctor account found.');
  await pool.end();
})();