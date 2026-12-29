require('../config/env');
const BASE = 'http://localhost:5000/api';

async function call(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

let failed = 0;
function check(label, ok, got) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : '   got: ' + JSON.stringify(got)}`);
  if (!ok) failed++;
}

// Logs in; if the account still has a temporary password, proves it is locked, changes it, logs in again.
async function loginAndUnlock(label, email, passwords, newPassword) {
  let r;
  let used;
  for (const p of passwords) {
    r = await call('POST', '/auth/login', { email, password: p });
    if (r.status === 200) { used = p; break; }
  }
  check(`${label}: login works`, r.status === 200, r);
  if (r.status !== 200) return null;

  let token = r.data.token;
  if (r.data.user.mustChangePassword) {
    const locked = await call('GET', '/departments', null, token);
    check(`${label}: locked while on temporary password`, locked.status === 403 && locked.data.code === 'PASSWORD_CHANGE_REQUIRED', locked);
    const ch = await call('POST', '/auth/change-password', { currentPassword: used, newPassword }, token);
    check(`${label}: password change works`, ch.status === 200, ch);
    r = await call('POST', '/auth/login', { email, password: newPassword });
    token = r.data.token;
  }
  return token;
}

(async () => {
  const bad = await call('POST', '/auth/login', { email: 'nobody@example.com', password: 'wrong' });
  check('wrong login is refused', bad.status === 401, bad);

  const adminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@example.com';
  const admin = await loginAndUnlock('admin', adminEmail, [process.env.SEED_ADMIN_PASSWORD, 'NewAdmin#2026'], 'NewAdmin#2026');
  if (admin) {
    const list = await call('GET', '/departments', null, admin);
    check('admin can list departments', list.status === 200 && Array.isArray(list.data), list);
    const add = await call('POST', '/departments', { name: 'Test Dept ' + Date.now() }, admin);
    check('admin can add a department', add.status === 201, add);
  }

  const raviTemp = process.argv[2];
  if (raviTemp) {
    const ravi = await loginAndUnlock('patient', 'ravi@example.com', [raviTemp, 'Ravi#Pass99'], 'Ravi#Pass99');
    if (ravi) {
      const list = await call('GET', '/departments', null, ravi);
      check('patient can list departments', list.status === 200, list);
      const add = await call('POST', '/departments', { name: 'Hacked Dept' }, ravi);
      check('patient cannot add a department', add.status === 403, add);
    }
  } else {
    console.log('(skipped patient checks: pass the patient temporary password as an argument)');
  }

  console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
})();