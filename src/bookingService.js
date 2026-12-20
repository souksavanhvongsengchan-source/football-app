'use strict';
const pool = require('./db');
const { HttpError } = require('./http');
const P = require('./pricing');

/** ຍົກເລີກລາຍການ unpaid ທີ່ໝົດເວລາ (ກັນກໍລະນີ event ຖານຂໍ້ມູນບໍ່ເປີດ). trigger ຈະປ່ອຍ slot ເອງ */
async function expireOverdue(conn = pool) {
  await conn.query("UPDATE bookings SET status = 'cancelled' WHERE status = 'unpaid' AND expires_at < NOW()");
}

/** ກວດວັນທີ/ຊົ່ວໂມງວ່າຈອງໄດ້ (ບໍ່ຜ່ານມາແລ້ວ ແລະບໍ່ໄກເກີນ) */
function assertBookable(date, hours) {
  if (!P.isValidDate(date)) throw new HttpError(400, 'ວັນທີບໍ່ຖືກຕ້ອງ (ຮູບແບບ YYYY-MM-DD)');
  const h = P.normalizeHours(hours);
  if (!h) throw new HttpError(400, `ຊົ່ວໂມງບໍ່ຖືກຕ້ອງ (ຕ້ອງເປັນເລກ ${P.OPEN_HOUR}-${P.LAST_HOUR})`);
  const now = P.laosNow();
  const diff = P.daysBetween(now.date, date);
  const maxDays = Number(process.env.MAX_ADVANCE_DAYS || 90);
  if (diff < 0) throw new HttpError(400, 'ບໍ່ສາມາດຈອງວັນທີ່ຜ່ານມາແລ້ວ');
  if (diff > maxDays) throw new HttpError(400, `ຈອງລ່ວງໜ້າໄດ້ສູງສຸດ ${maxDays} ວັນ`);
  if (diff === 0 && h[0] <= now.hour) throw new HttpError(400, 'ມີຊົ່ວໂມງທີ່ຜ່ານມາແລ້ວ ຫຼືກຳລັງດຳເນີນຢູ່');
  return h;
}

/**
 * ສ້າງການຈອງ (transaction ດຽວ). ຖ້າ slot ຊ້ອນ → 409.
 * opts: { userId, customerName, phone, fieldId, date, hours, promoCode, status, method, deposit }
 */
async function createBooking(opts) {
  const hours = assertBookable(opts.date, opts.hours);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await expireOverdue(conn);

    const [frows] = await conn.query('SELECT id, price, is_active FROM fields WHERE id = ? FOR UPDATE', [opts.fieldId]);
    const field = frows[0];
    if (!field || !field.is_active) throw new HttpError(404, 'ບໍ່ພົບເດີ່ນນີ້ ຫຼືປິດໃຫ້ບໍລິການ');

    let pct = 0;
    let promoCode = null;
    if (opts.promoCode) {
      const code = String(opts.promoCode).trim().toUpperCase();
      const [prows] = await conn.query('SELECT code, pct FROM promos WHERE code = ? AND is_active = 1', [code]);
      if (!prows[0]) throw new HttpError(400, 'ໂຄ້ດສ່ວນຫຼຸດບໍ່ຖືກຕ້ອງ ຫຼືໝົດອາຍຸ');
      pct = prows[0].pct;
      promoCode = prows[0].code;
    }

    const { gross, total } = P.calcPrice(Number(field.price), hours.length, pct);
    const deposit = Math.min(Math.max(Number(opts.deposit || 0), 0), total);
    const status = opts.status || 'unpaid';

    // ເລກການຈອງ: ນັບຕໍ່ວັນ (ເວລາລາວ). ແຖວ counter ຖືກລັອກຈົນ commit ຈຶ່ງບໍ່ຊ້ຳ
    const today = P.laosNow().date;
    await conn.query(
      'INSERT INTO booking_counters (`day`, seq) VALUES (?, 1) ON DUPLICATE KEY UPDATE seq = seq + 1', [today]);
    const [crow] = await conn.query('SELECT seq FROM booking_counters WHERE `day` = ?', [today]);
    const id = P.makeBookingId(today, crow[0].seq);

    await conn.query(
      `INSERT INTO bookings
        (id, user_id, customer_name, phone, field_id, \`date\`, hours, gross, promo_code, promo_pct,
         total, deposit, balance, status, method, expires_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, NOW() + INTERVAL 30 MINUTE)`,
      [id, opts.userId || null, opts.customerName, opts.phone, field.id, opts.date, JSON.stringify(hours),
        gross, promoCode, pct, total, deposit, total - deposit, status, opts.method || 'none']);

    const values = hours.map((h) => [id, field.id, opts.date, h]);
    try {
      await conn.query('INSERT INTO booking_slots (booking_id, field_id, `date`, `hour`) VALUES ?', [values]);
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'ເວລານີ້ມີຄົນຈອງແລ້ວ ກະລຸນາເລືອກເວລາອື່ນ', 'SLOT_TAKEN');
      throw e;
    }

    await conn.commit();
    return id;
  } catch (e) {
    try { await conn.rollback(); } catch { /* ignore */ }
    throw e;
  } finally {
    conn.release();
  }
}

async function getBooking(id, conn = pool) {
  const [rows] = await conn.query(
    `SELECT b.*, f.name AS field_name, f.size AS field_size
       FROM bookings b JOIN fields f ON f.id = b.field_id WHERE b.id = ?`, [id]);
  return rows[0] || null;
}

/** ແປງ row ຈາກ DB ເປັນ JSON ສຳລັບ client */
function present(b) {
  if (!b) return b;
  let hours = b.hours;
  if (typeof hours === 'string') { try { hours = JSON.parse(hours); } catch { hours = []; } }
  return { ...b, hours };
}

module.exports = { expireOverdue, assertBookable, createBooking, getBooking, present };