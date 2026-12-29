const crypto = require('crypto');
const bcrypt = require('bcrypt');

const SALT_ROUNDS = 12;
// No look-alike characters (0/O, 1/l/I) so a temporary password is easy to type
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';

const hashPassword = (plain) => bcrypt.hash(plain, SALT_ROUNDS);
const verifyPassword = (plain, hash) => bcrypt.compare(plain, hash);

function generateTempPassword(length = 10) {
  const all = LETTERS + DIGITS;
  // Guarantee at least one letter and one digit
  const chars = [
    LETTERS[crypto.randomInt(LETTERS.length)],
    DIGITS[crypto.randomInt(DIGITS.length)],
  ];
  while (chars.length < length) chars.push(all[crypto.randomInt(all.length)]);
  // Shuffle so the letter and digit are not always first
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const randomToken = () => crypto.randomBytes(32).toString('hex');

module.exports = { hashPassword, verifyPassword, generateTempPassword, sha256, randomToken };