'use strict';
require('dotenv').config();
const pool = require('../src/db');
const S = require('../src/bookingService');

const d = new Date(Date.now() + 7 * 3600e3 + 86400e3).toISOString().slice(0, 10); // tomorrow (Laos)
const base = { customerName: 'Test', phone: '02012345678', fieldId: 1, date: d, hours: [18, 19] };

(async () => {
  const id = await S.createBooking(base);
  console.log('1) created:', S.present(await S.getBooking(id)));

  try { await S.createBooking({ ...base, hours: [19, 20] }); console.log('2) FAIL: double booking allowed!'); }
  catch (e) { console.log('2) double booking blocked:', e.status, e.code); }

  try { await S.createBooking({ ...base, date: '2020-01-01' }); }
  catch (e) { console.log('3) past date blocked:', e.status); }

  await pool.query('DELETE FROM booking_slots WHERE booking_id = ?', [id]);
  await pool.query('DELETE FROM bookings WHERE id = ?', [id]);
  console.log('cleaned up');
})()
  .catch((e) => console.error('ERROR', e.status || '', e.code || '', e.message))
  .finally(() => pool.end());
