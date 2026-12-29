require('../config/env');
const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');

(async () => {
  const file = path.join(__dirname, '../../db/schema.sql');
  const sql = fs.readFileSync(file, 'utf8');
  if (!sql.trim()) {
    throw new Error('db/schema.sql is empty. Paste the SQL from Step 5 into it and save the file.');
  }
  await pool.query(sql);
  console.log('Schema applied.');
  await pool.end();
})().catch((err) => {
  console.error('Schema failed:', err.message);
  process.exit(1);
});