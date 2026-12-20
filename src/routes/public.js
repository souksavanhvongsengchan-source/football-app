'use strict';
const express = require('express');
const pool = require('../db');
const P = require('../pricing');
const { HttpError, wrap, toId } = require('../http');
const { expireOverdue } = require('../bookingService');

const router = express.Router();

// ລາຍການເດີ່ນທີ່ເປີດໃຫ້ບໍລິການ
router.get('/fields', wrap(async (_req, res) => {
  const [rows] = await pool.query(
    'SELECT id, name, size, price, img_url FROM fields WHERE is_active = 1 ORDER BY size, name');
  res.json(rows);
}));

// ຊົ່ວໂມງທີ່ຈອງແລ້ວ/ວ່າງ ຂອງເດີ່ນໃນວັນໜຶ່ງ
router.get('/fields/:id/availability', wrap(async (req, res) => {
  const id = toId(req.params.id);
  const date = req.query.date;
  if (!id) throw new HttpError(400, 'ລະຫັດເດີ່ນບໍ່ຖືກຕ້ອງ');
  if (!P.isValidDate(date)) throw new HttpError(400, 'ວັນທີບໍ່ຖືກຕ້ອງ (YYYY-MM-DD)');

  await expireOverdue();
  const [frows] = await pool.query('SELECT id, name, price FROM fields WHERE id = ? AND is_active = 1', [id]);
  if (!frows[0]) throw new HttpError(404, 'ບໍ່ພົບເດີ່ນ');

  const [taken] = await pool.query(
    'SELECT `hour` FROM booking_slots WHERE field_id = ? AND `date` = ? AND is_active = 1', [id, date]);
  const takenSet = new Set(taken.map((r) => r.hour));
  const now = P.laosNow();
  const diff = P.daysBetween(now.date, date);

  const slots = [];
  for (let h = P.OPEN_HOUR; h <= P.LAST_HOUR; h++) {
    const past = diff < 0 || (diff === 0 && h <= now.hour);
    slots.push({ hour: h, label: `${String(h).padStart(2, '0')}:00-${String(h + 1).padStart(2, '0')}:00`,
      available: !past && !takenSet.has(h) });
  }
  res.json({ field: frows[0], date, slots });
}));

// ກວດໂຄ້ດສ່ວນຫຼຸດ
router.get('/promos/:code', wrap(async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const [rows] = await pool.query('SELECT code, pct FROM promos WHERE code = ? AND is_active = 1', [code]);
  if (!rows[0]) throw new HttpError(404, 'ໂຄ້ດສ່ວນຫຼຸດບໍ່ຖືກຕ້ອງ ຫຼືໝົດອາຍຸ');
  res.json(rows[0]);
}));

// ບັນຊີຮັບເງິນ ສຳລັບສະແດງໜ້າຈ່າຍເງິນ
router.get('/settings/payment', wrap(async (_req, res) => {
  const [rows] = await pool.query('SELECT bank, account_name, account_no, qr_url FROM settings WHERE id = 1');
  res.json(rows[0] || {});
}));

module.exports = router;