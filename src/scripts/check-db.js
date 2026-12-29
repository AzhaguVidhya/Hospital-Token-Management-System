require('../config/env');
const { query, pool } = require('../config/db');

(async () => {
  const db = await query('SELECT current_database() AS db');
  console.log('Backend is connected to database:', db.rows[0].db);

  const t = await query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
  );
  console.log('Tables found:', t.rows.map((r) => r.table_name));

  await pool.end();
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});