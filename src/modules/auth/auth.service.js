const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const env = require('../../config/env');
const AppError = require('../../utils/AppError');
const { query, withTransaction } = require('../../config/db');
const { verifyPassword, hashPassword, generateTempPassword, randomToken, sha256 } = require('../../utils/password');
const { sendTemporaryPassword, sendPasswordReset } = require('../notify/emailService');
const audit = require('../../utils/audit');
// A real hash used when the email doesn't exist, so the reply takes the same time
// either way and nobody can tell which emails have accounts.
const DUMMY_HASH = bcrypt.hashSync(randomToken(), 12);

// The user fields that are safe to send to the browser (never the password hash)
const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  mustChangePassword: u.must_change_password,
  preferredLanguage: u.preferred_language,
});

const signToken = (user) =>
  jwt.sign({ role: user.role }, env.jwtSecret, {
    subject: String(user.id),
    expiresIn: env.jwtExpiresIn,
  });

async function login({ email, password }) {
  const { rows } = await query('SELECT * FROM users WHERE LOWER(email) = $1', [email]);
  const user = rows[0];

  const passwordOk = await verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !passwordOk) {
    throw new AppError(401, 'Email or password is not correct.');
  }
  if (!user.is_active) {
    throw new AppError(403, 'This account has been deactivated. Please contact the hospital.');
  }

  return { token: signToken(user), user: publicUser(user) };
}

async function getMe(userId) {
  const { rows } = await query('SELECT * FROM users WHERE id = $1', [userId]);
  return publicUser(rows[0]);
}
async function registerPatient({ name, email, phone, dob, gender }) {
  const tempPassword = generateTempPassword();
  const passwordHash = await hashPassword(tempPassword);
  
  try {
    await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO users (name, email, password_hash, role, must_change_password)
         VALUES ($1, $2, $3, 'PATIENT', TRUE) RETURNING id`,
        [name, email, passwordHash]
      );
      await client.query(
        `INSERT INTO patients (user_id, relationship, name, dob, gender, phone, email, created_by)
         VALUES ($1, 'SELF', $2, $3, $4, $5, $6, $1)`,
        [rows[0].id, name, dob || null, gender || null, phone, email]
      );
      // Sent inside the transaction: if the email fails, nothing is saved.
      await sendTemporaryPassword({ to: email, name, tempPassword });
    });
  } catch (err) {
    // 23505 = PostgreSQL's "unique violation", i.e. this email already has an account
    if (err.code === '23505') {
      throw new AppError(409, 'An account with this email already exists. Try logging in.', 'EMAIL_EXISTS');
    }
    throw err;
  }
  return { message: 'Account created. We emailed you a temporary password.' };
}
async function changePassword(userId, { currentPassword, newPassword }) {
  const { rows } = await query('SELECT password_hash FROM users WHERE id = $1', [userId]);
  const ok = await verifyPassword(currentPassword, rows[0].password_hash);
  if (!ok) throw new AppError(400, 'Your current password is not correct.');
  if (currentPassword === newPassword) {
    throw new AppError(400, 'Choose a password different from the current one.');
  }

  const hash = await hashPassword(newPassword);
  await query(
    'UPDATE users SET password_hash = $1, must_change_password = FALSE, updated_at = NOW() WHERE id = $2',
    [hash, userId]
  );
  await audit(userId, 'PASSWORD_CHANGED', 'user', userId);
  return { message: 'Your password has been changed.' };
}
// Always gives the same reply, so the form cannot reveal which emails have accounts.
async function forgotPassword({ email }) {
  const generic = { message: 'If an account exists for this email, we have sent a reset link.' };

  const { rows } = await query('SELECT id, name, email, is_active FROM users WHERE LOWER(email) = $1', [email]);
  const user = rows[0];
  if (!user || !user.is_active) return generic;

  const token = randomToken(); // this goes in the email
  await withTransaction(async (client) => {
    // Cancel any older unused links for this user
    await client.query('UPDATE password_resets SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    // Only a hash of the token is stored, like a password
    await client.query(
      `INSERT INTO password_resets (user_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + ($3 || ' minutes')::interval)`,
      [user.id, sha256(token), String(env.resetTokenMinutes)]
    );
  });

  try {
    await sendPasswordReset({
      to: user.email,
      name: user.name,
      resetUrl: `${env.frontendUrl}/reset-password?token=${token}`,
      minutes: env.resetTokenMinutes,
    });
  } catch (err) {
    console.error('Reset email failed:', err.message); // the reply stays the same either way
  }
  await audit(user.id, 'PASSWORD_RESET_REQUESTED', 'user', user.id);
  return generic;
}

async function resetPassword({ token, newPassword }) {
  const hash = await hashPassword(newPassword);

  const userId = await withTransaction(async (client) => {
    // FOR UPDATE locks the row so the same link cannot be used twice at the same moment
    const { rows } = await client.query(
      `SELECT id, user_id FROM password_resets
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW() FOR UPDATE`,
      [sha256(token)]
    );
    if (!rows[0]) {
      throw new AppError(400, 'This reset link is not valid or has expired. Request a new one.', 'RESET_INVALID');
    }
    await client.query('UPDATE password_resets SET used_at = NOW() WHERE id = $1', [rows[0].id]);
    await client.query(
      'UPDATE users SET password_hash = $1, must_change_password = FALSE, updated_at = NOW() WHERE id = $2',
      [hash, rows[0].user_id]
    );
    return rows[0].user_id;
  });

  await audit(userId, 'PASSWORD_RESET_DONE', 'user', userId);
  return { message: 'Password updated. You can now log in.' };
}
module.exports = { login, getMe, registerPatient, changePassword, forgotPassword, resetPassword, publicUser };