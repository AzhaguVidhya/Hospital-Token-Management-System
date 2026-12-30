require('../config/env');
const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');
(async () => {
  for (const f of ['schema.sql']) {
    await pool.query(fs.readFileSync(path.join(__dirname, '../../db', f), 'utf8'));
    console.log('Applied', f);
  }
})().catch((e) => { console.error('FAILED:', e.message); process.exitCode = 1; }).finally(() => pool.end());
