require('../config/env'); // loads .env
const { query, pool } = require('../config/db');
const { hashPassword } = require('../utils/password');

const DEPARTMENTS = ['General Medicine', 'Cardiology', 'Pediatrics', 'Orthopedics', 'Gynecology', 'ENT'];

async function seed() {
  const name = process.env.SEED_ADMIN_NAME || 'Hospital Admin';
  const email = (process.env.SEED_ADMIN_EMAIL || 'admin@example.com').toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password) throw new Error('Set SEED_ADMIN_PASSWORD in .env first.');

  // Does this admin already exist?
  const existing = await query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);

  if (existing.rowCount > 0) {
    console.log(`Admin ${email} already exists.`);
  } else {
    const hash = await hashPassword(password);
    await query(
      `INSERT INTO users (name, email, password_hash, role, must_change_password)
       VALUES ($1, $2, $3, 'ADMIN', TRUE)`,
      [name, email, hash]
    );
    console.log(`Admin created: ${email} (must change the password at first login)`);
  }

  for (const dep of DEPARTMENTS) {
    await query('INSERT INTO departments (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [dep]);
  }
  console.log('Departments ready.');

  await pool.end(); // close the database connection so the script can exit
}

seed().catch((err) => {
  console.error(err.message);
  process.exit(1);
});