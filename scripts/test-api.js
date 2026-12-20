const BASE = process.env.BASE || 'http://localhost:3000/api';
const ADMIN_PW = process.env.ADMIN_PW || 'Admin@12345';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
let pass = 0, fail = 0;

async function call(method, path, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body) headers['Content-Type'] = 'application/json';
  const t = performance.now();
  const res = await fetch(BASE + path, { method, headers, body: form || (body && JSON.stringify(body)) });
  const time = performance.now() - t;
  const data = await res.json().catch(() => null);
  return { status: res.status, data, time };
}
function check(name, ok, detail) {
  ok ? pass++ : fail++;
  console.log((ok ? 'OK   ' : 'FAIL ') + name + (ok ? '' : '  -> ' + detail));
}
const eq = (name, r, s) => check(name, r.status === s, 'HTTP ' + r.status + ' (expected ' + s + ') ' + JSON.stringify(r.data));
const day = n => new Date(Date.now() + 7 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const slip = type => { const f = new FormData(); f.append('slip', new Blob([png], { type: type || 'image/png' }), 's.png'); return f; };
const pct = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];

(async () => {
  const rnd = Math.random().toString(36).slice(2, 8);
  const made = [], uids = [];
  let r;

  console.log('\n== 1. Basic ==');
  eq('health', await call('GET', '/health'), 200);
  r = await call('GET', '/fields'); eq('list fields', r, 200);
  const field = r.data[0];
  check('fields not empty', Array.isArray(r.data) && r.data.length > 0, 'empty');
  eq('availability', await call('GET', '/fields/' + field.id + '/availability?date=' + day(1)), 200);
  eq('payment settings', await call('GET', '/settings/payment'), 200);
  eq('unknown promo -> 404', await call('GET', '/promos/NOPE123'), 404);
  eq('unknown route -> 404', await call('GET', '/not-exist'), 404);

  console.log('\n== 2. Auth ==');
  r = await call('POST', '/auth/login', { body: { username: 'admin', password: ADMIN_PW } }); eq('admin login', r, 200);
  const admin = r.data && r.data.token;
  if (!admin) { console.log('Cannot continue: set ADMIN_PW env var'); process.exit(1); }
  eq('wrong password -> 401', await call('POST', '/auth/login', { body: { username: 'admin', password: 'wrong-pass-1' } }), 401);
  eq('SQL injection login -> 401', await call('POST', '/auth/login', { body: { username: "' OR 1=1 --", password: 'x' } }), 401);
  async function reg(u) {
    const x = await call('POST', '/auth/register', { body: { username: u, password: 'Test@12345', phone: '02055555555', name: u } });
    const me = x.data && x.data.token ? await call('GET', '/auth/me', { token: x.data.token }) : null;
    if (me) uids.push((me.data.user || me.data).id);
    return x;
  }
  const u1 = 'tst' + rnd + 'a', u2 = 'tst' + rnd + 'b';
  r = await reg(u1); eq('register customer 1', r, 200 + (r.status === 201 ? 1 : 0)); const c1 = r.data.token;
  r = await reg(u2); check('register customer 2', !!r.data.token, 'HTTP ' + r.status); const c2 = r.data.token;
  eq('duplicate username -> 409', await call('POST', '/auth/register', { body: { username: u1, password: 'Test@12345', phone: '02055555555', name: u1 } }), 409);
  eq('no token -> 401 (bookings/mine)', await call('GET', '/bookings/mine'), 401);
  eq('no token -> 401 (admin/users)', await call('GET', '/admin/users'), 401);
  eq('bad token -> 401', await call('GET', '/auth/me', { token: 'abc.def.ghi' }), 401);
  eq('customer -> admin/users 403', await call('GET', '/admin/users', { token: c1 }), 403);
  eq('customer -> admin/bookings 403', await call('GET', '/admin/bookings', { token: c1 }), 403);
  eq('customer edit price 403', await call('PUT', '/admin/fields/' + field.id, { token: c1, body: { price: 1 } }), 403);
  eq('admin list users', await call('GET', '/admin/users', { token: admin }), 200);

  console.log('\n== 3. Booking flow ==');
  const dA = day(41 + Math.floor(Math.random() * 30));
  const book = (token, hours, date, extra) => call('POST', '/bookings', { token, body: Object.assign({ field_id: field.id, date: date || dA, hours, phone: '02055555555' }, extra) });
  r = await book(c1, [10, 11]); eq('create booking', r, 201);
  const A = r.data && r.data.id; if (A) made.push(A);
  check('status unpaid', r.data && r.data.status === 'unpaid', JSON.stringify(r.data));
  check('total = price x hours', r.data && Number(r.data.total) === Number(field.price) * 2, 'total=' + (r.data && r.data.total));
  const dup = await book(c1, [11, 12]); eq('overlap -> 409', dup, 409);
  check('overlap code SLOT_TAKEN', dup.data && dup.data.code === 'SLOT_TAKEN', JSON.stringify(dup.data));
  eq('past date -> 400', await book(c1, [10], '2020-01-01'), 400);
  eq('too far ahead -> 400', await book(c1, [10], day(200)), 400);
  eq('invalid hour -> 400', await book(c1, [3]), 400);
  eq('bad date format -> 400', await book(c1, [10], '12/31/2026'), 400);
  eq('missing field -> 404', await call('POST', '/bookings', { token: c1, body: { field_id: 99999, date: dA, hours: [20], phone: '02055555555' } }), 404);
  eq('bad promo -> 400', await book(c1, [20], dA, { promo_code: 'NOPE123' }), 400);
  eq('forge status ignored', await book(c1, [19], dA, { status: 'confirmed', deposit: 999 }), 201);
  r = await call('GET', '/bookings/mine', { token: c1 });
  const forged = r.data.find(b => b.hours && b.hours[0] === 19 && b.date === dA);
  if (forged) made.push(forged.id);
  check('forged status/deposit ignored', forged && forged.status === 'unpaid' && Number(forged.deposit) === 0, JSON.stringify(forged));
  eq('owner can view', await call('GET', '/bookings/' + A, { token: c1 }), 200);
  eq('other customer view -> 404', await call('GET', '/bookings/' + A, { token: c2 }), 404);
  r = await call('GET', '/fields/' + field.id + '/availability?date=' + dA);
  check('slot shown as taken', r.data.slots.find(s => s.hour === 10).available === false, 'still available');

  console.log('\n== 4. Slip + confirm ==');
  eq('slip without file -> 400', await call('POST', '/bookings/' + A + '/slip', { token: c1, form: (() => { const f = new FormData(); f.append('x', '1'); return f; })() }), 400);
  eq('slip wrong type -> 400', await call('POST', '/bookings/' + A + '/slip', { token: c1, form: slip('text/plain') }), 400);
  eq('other customer slip -> 404', await call('POST', '/bookings/' + A + '/slip', { token: c2, form: slip() }), 404);
  r = await call('POST', '/bookings/' + A + '/slip', { token: c1, form: slip() }); eq('upload slip', r, 200);
  check('status pending', r.data && r.data.status === 'pending' && !!r.data.slip_url, JSON.stringify(r.data));
  eq('upload slip twice -> 409', await call('POST', '/bookings/' + A + '/slip', { token: c1, form: slip() }), 409);
  eq('customer confirm -> 403', await call('POST', '/admin/bookings/' + A + '/confirm', { token: c1, body: {} }), 403);
  r = await call('POST', '/admin/bookings/' + A + '/confirm', { token: admin, body: {} }); eq('admin confirm', r, 200);
  const tot = Number(r.data.total);
  check('deposit = 50%', Number(r.data.deposit) === Math.round(tot / 2), 'deposit=' + r.data.deposit + ' total=' + tot);
  check('balance = total - deposit', Number(r.data.balance) === tot - Number(r.data.deposit), 'balance=' + r.data.balance);
  eq('confirm twice -> 409', await call('POST', '/admin/bookings/' + A + '/confirm', { token: admin, body: {} }), 409);
  eq('customer cancel confirmed -> 403', await call('POST', '/bookings/' + A + '/cancel', { token: c1 }), 403);
  eq('admin cancel confirmed', await call('POST', '/bookings/' + A + '/cancel', { token: admin }), 200);
  r = await call('GET', '/fields/' + field.id + '/availability?date=' + dA);
  check('slot freed after cancel', r.data.slots.find(s => s.hour === 10).available === true, 'still taken');
  r = await book(c1, [15], dA); if (r.data && r.data.id) made.push(r.data.id);
  eq('pay at counter', await call('POST', '/bookings/' + r.data.id + '/counter', { token: c1 }), 200);
  r = await book(c1, [16], dA); if (r.data && r.data.id) made.push(r.data.id);
  eq('customer cancel unpaid', await call('POST', '/bookings/' + r.data.id + '/cancel', { token: c1 }), 200);

  console.log('\n== 5. Admin validation ==');
  eq('price text -> 400', await call('PUT', '/admin/fields/' + field.id, { token: admin, body: { price: 'abc' } }), 400);
  eq('field size 6 -> 400', await call('PUT', '/admin/fields/' + field.id, { token: admin, body: { size: 6 } }), 400);
  eq('promo 101% -> 400', await call('PUT', '/admin/promos/ZZTEST', { token: admin, body: { pct: 101 } }), 400);
  eq('short staff password -> 400', await call('POST', '/admin/users', { token: admin, body: { username: 'zz' + rnd, password: '123', role: 'staff', name: 'x' } }), 400);
  eq('admin cannot disable self', await call('PUT', '/admin/users/1/active', { token: admin, body: { is_active: false } }), 400);
  r = await call('POST', '/auth/login', { body: { username: 'admin', password: 'x'.repeat(200000) } });
  check('oversized body -> 413 (not 500)', r.status === 413, 'HTTP ' + r.status);

  console.log('\n== 6. Concurrency: 10 users book same slot at once ==');
  const dB = day(72 + Math.floor(Math.random() * 12));
  const rs = await Promise.all(Array.from({ length: 10 }, () => book(c1, [14], dB)));
  const ok201 = rs.filter(x => x.status === 201), ok409 = rs.filter(x => x.status === 409);
  ok201.forEach(x => made.push(x.data.id));
  check('exactly 1 succeeds, 9 rejected', ok201.length === 1 && ok409.length === 9,
    '201=' + ok201.length + ' 409=' + ok409.length + ' other=' + rs.filter(x => ![201, 409].includes(x.status)).map(x => x.status));

  console.log('\n== 7. Performance (this machine, dev mode) ==');
  const seq = [];
  for (let i = 0; i < 100; i++) seq.push((await call('GET', '/fields')).time);
  console.log('GET /fields x100 sequential: avg ' + (seq.reduce((a, b) => a + b) / seq.length).toFixed(1) + ' ms, p95 ' + pct(seq, 0.95).toFixed(1) + ' ms, max ' + Math.max(...seq).toFixed(1) + ' ms');
  check('p95 < 200 ms', pct(seq, 0.95) < 200, pct(seq, 0.95).toFixed(1) + ' ms');
  const t0 = performance.now();
  const burst = await Promise.all(Array.from({ length: 200 }, (_, i) => call('GET', i % 2 ? '/fields' : '/fields/' + field.id + '/availability?date=' + day(2))));
  const sec = (performance.now() - t0) / 1000;
  console.log('200 concurrent requests: ' + sec.toFixed(2) + ' s total = ' + (200 / sec).toFixed(0) + ' req/s, errors: ' + burst.filter(x => x.status !== 200).length);
  check('no errors under load', burst.every(x => x.status === 200), burst.filter(x => x.status !== 200).map(x => x.status).join(','));
  r = await call('GET', '/admin/bookings', { token: admin });
  console.log('GET /admin/bookings (' + (r.data ? r.data.length : '?') + ' rows): ' + r.time.toFixed(1) + ' ms');

  console.log('\n== cleanup ==');
  for (const id of made) await call('POST', '/bookings/' + id + '/cancel', { token: admin });
  for (const id of uids) await call('PUT', '/admin/users/' + id + '/active', { token: admin, body: { is_active: false } });
  console.log('cancelled ' + made.length + ' test bookings, disabled ' + uids.length + ' test users');

  console.log('\nRESULT: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
