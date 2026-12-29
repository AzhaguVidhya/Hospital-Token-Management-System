const { query } = require('../config/db');

// Best effort: a failed audit write must never break the action it describes.
async function audit(userId, action, entity, entityId, details) {
  try {
    await query(
      'INSERT INTO audit_logs (user_id, action, entity, entity_id, details) VALUES ($1,$2,$3,$4,$5)',
      [userId || null, action, entity || null, entityId || null, details ? JSON.stringify(details) : null]
    );
  } catch (err) {
    console.error('Audit log failed:', err.message);
  }
}

module.exports = audit;