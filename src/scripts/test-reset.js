require('../config/env');
const BASE = 'http://localhost:5000/api';

async function post(path, body) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const show = (label, ok, got) => console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : '   got: ' + JSON.stringify(got)}`);

(async () => {
  const token = process.argv[2];
  if (!token) return console.log('Usage: node src/scripts/test-reset.js <token from the reset link>');

  const email = 'ravi@example.com';
  const newPassword = 'Reset#Pass77';

  let r = await post('/auth/reset-password', { token, newPassword });
  show('reset with the link works', r.status === 200, r);

  r = await post('/auth/reset-password', { token, newPassword: 'Another#Pass1' });
  show('the same link cannot be used twice', r.status === 400, r);

  r = await post('/auth/login', { email, password: newPassword });
  show('login with the new password works', r.status === 200, r);
})();