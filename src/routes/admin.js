'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const pool = require('../db');
const P = require('../pricing');
const { HttpError, wrap, isStr, toId, parseHours } = require('../http');
const { requireAuth, requireRole } = require('../auth');
const S = require('../bookingService');

const router = express.Router();
router.use(requireAuth);

const staff = requireRole('staff', 'admin');
const admin = requireRole('admin');

/* ======================= ການຈອງ (ພະນັກງານ + ແອັດມິນ) ======================= */

router.get('/bookings', staff, wrap(async (req, res) => {
  await S.expireOverdue();
  const where = [];
  const args = [];
  if (req.query.date) {
    if (!P.isValidDate(req.query.date)) throw new HttpError(400, 'ວັນທີບໍ່ຖືກຕ້ອງ');
    where.push('b.`date` = ?'); args.push(req.query.date);
  }
  if (req.query.status) {
    if (!['unpaid', 'pending', 'confirmed', 'cancelled'].includes(req.query.status)) throw new HttpError(400, 'ສະຖານະບໍ່ຖືກຕ້ອງ');
    where.push('b.status = ?'); args.push(req.query.status);
  }
  const [rows] = await pool.query(
    `SELECT b.*, f.name AS field_name FROM bookings b JOIN fields f ON f.id = b.field_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY b.\`date\` DESC, b.created_at DESC LIMIT 300`, args);
  res.json(rows.map(S.present));
}));

// ຢືນຢັນການຈ່າຍ. body.deposit = ຈຳນວນເງິນທີ່ໄດ້ຮັບ (ບໍ່ໃສ່ = ມັດຈຳ 50%)
router.post('/bookings/:id/confirm', staff, wrap(async (req, res) => {
  const b = await S.getBooking(String(req.params.id));
  if (!b) throw new HttpError(404, 'ບໍ່ພົບການຈອງ');
  if (b.status !== 'pending') throw new HttpError(409, 'ຢືນຢັນໄດ້ສະເພາະການຈອງທີ່ຢູ່ໃນສະຖານະ pending');
  let deposit = Math.round(Number(b.total) / 2);
  if (req.body && req.body.deposit !== undefined) {
    deposit = Number(req.body.deposit);
    if (!Number.isInteger(deposit) || deposit < 0 || deposit > Number(b.total)) {
      throw new HttpError(400, 'ຈຳນວນເງິນບໍ່ຖືກຕ້ອງ (0 ຫາຍອດລວມ)');
    }
  }
  const [r] = await pool.query(
    "UPDATE bookings SET status = 'confirmed', deposit = ?, balance = total - ? WHERE id = ? AND status = 'pending'",
    [deposit, deposit, b.id]);
  if (!r.affectedRows) throw new HttpError(409, 'ສະຖານະການຈອງຖືກປ່ຽນໄປແລ້ວ');
  res.json(S.present(await S.getBooking(b.id)));
}));

// ຈອງໃຫ້ລູກຄ້າທີ່ມາເຄົາເຕີ (walk-in): ຢືນຢັນທັນທີ
router.post('/bookings', staff, wrap(async (req, res) => {
  const { field_id, date, hours, promo_code, customer_name, phone, deposit } = req.body || {};
  const fieldId = toId(field_id);
  if (!fieldId) throw new HttpError(400, 'ກະລຸນາເລືອກເດີ່ນ');
  if (!isStr(customer_name, 1, 100)) throw new HttpError(400, 'ກະລຸນາໃສ່ຊື່ລູກຄ້າ');
  if (!isStr(phone, 6, 20)) throw new HttpError(400, 'ກະລຸນາໃສ່ເບີໂທ');
  const id = await S.createBooking({
    userId: null, customerName: customer_name.trim(), phone: phone.trim(), fieldId, date,
    hours: parseHours(hours), promoCode: promo_code, status: 'confirmed', method: 'counter',
    deposit: Number.isInteger(deposit) ? deposit : 0,
  });
  res.status(201).json(S.present(await S.getBooking(id)));
}));

/* ======================= ເດີ່ນ (ແອັດມິນ) ======================= */

function readField(body, partial = false) {
  const out = {};
  if (!partial || body.name !== undefined) {
    if (!isStr(body.name, 1, 100)) throw new HttpError(400, 'ຊື່ເດີ່ນບໍ່ຖືກຕ້ອງ');
    out.name = body.name.trim();
  }
  if (!partial || body.size !== undefined) {
    if (![5, 7, 9, 11].includes(body.size)) throw new HttpError(400, 'ຂະໜາດເດີ່ນຕ້ອງເປັນ 5, 7, 9 ຫຼື 11');
    out.size = body.size;
  }
  if (!partial || body.price !== undefined) {
    if (!Number.isInteger(body.price) || body.price < 0) throw new HttpError(400, 'ລາຄາຕ້ອງເປັນເລກເຕັມ >= 0');
    out.price = body.price;
  }
  if (body.img_url !== undefined) out.img_url = body.img_url ? String(body.img_url).slice(0, 2000) : null;
  if (body.is_active !== undefined) out.is_active = body.is_active ? 1 : 0;
  return out;
}

router.get('/fields', admin, wrap(async (_req, res) => {
  const [rows] = await pool.query('SELECT * FROM fields ORDER BY id');
  res.json(rows);
}));

router.post('/fields', admin, wrap(async (req, res) => {
  const f = readField(req.body || {});
  try {
    const [r] = await pool.query('INSERT INTO fields SET ?', [f]);
    res.status(201).json({ id: r.insertId, ...f });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'ຊື່ເດີ່ນນີ້ມີແລ້ວ');
    throw e;
  }
}));

router.put('/fields/:id', admin, wrap(async (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(400, 'ລະຫັດບໍ່ຖືກຕ້ອງ');
  const f = readField(req.body || {}, true);
  if (!Object.keys(f).length) throw new HttpError(400, 'ບໍ່ມີຂໍ້ມູນໃຫ້ແກ້');
  try {
    const [r] = await pool.query('UPDATE fields SET ? WHERE id = ?', [f, id]);
    if (!r.affectedRows) throw new HttpError(404, 'ບໍ່ພົບເດີ່ນ');
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'ຊື່ເດີ່ນນີ້ມີແລ້ວ');
    throw e;
  }
  const [rows] = await pool.query('SELECT * FROM fields WHERE id = ?', [id]);
  res.json(rows[0]);
}));

// ອັບໂຫຼດຮູບເດີ່ນ → uploads/fields/
const IMG_DIR = path.join(__dirname, '..', '..', 'uploads', 'fields');
fs.mkdirSync(IMG_DIR, { recursive: true });
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const imgUpload = multer({
  storage: multer.diskStorage({
    destination: IMG_DIR,
    filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${EXT[file.mimetype] || ''}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    EXT[file.mimetype] ? cb(null, true) : cb(new HttpError(400, 'ອັບໂຫຼດໄດ້ສະເພາະຮູບ JPG, PNG, WEBP')),
});

router.post('/fields/:id/image', admin, imgUpload.single('image'), wrap(async (req, res) => {
  try {
    const id = toId(req.params.id);
    if (!id) throw new HttpError(400, 'ລະຫັດບໍ່ຖືກຕ້ອງ');
    if (!req.file) throw new HttpError(400, 'ກະລຸນາເລືອກຮູບ');
    const [[old]] = await pool.query('SELECT img_url FROM fields WHERE id = ?', [id]);
    if (!old) throw new HttpError(404, 'ບໍ່ພົບເດີ່ນ');
    const url = `/uploads/fields/${req.file.filename}`;
    await pool.query('UPDATE fields SET img_url = ? WHERE id = ?', [url, id]);
    if (old.img_url && old.img_url.startsWith('/uploads/fields/')) {
      fs.unlink(path.join(IMG_DIR, path.basename(old.img_url)), () => {}); // ລຶບຮູບເກົ່າ
    }
    res.json({ id, img_url: url });
  } catch (e) {
    if (req.file) fs.unlink(req.file.path, () => {});
    throw e;
  }
}));

/* ======================= ໂຄ້ດສ່ວນຫຼຸດ (ແອັດມິນ) ======================= */

router.get('/promos', admin, wrap(async (_req, res) => {
  const [rows] = await pool.query('SELECT * FROM promos ORDER BY code');
  res.json(rows);
}));

router.put('/promos/:code', admin, wrap(async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{2,30}$/.test(code)) throw new HttpError(400, 'ໂຄ້ດຕ້ອງ 2-30 ໂຕ (A-Z, 0-9, _ -)');
  const { pct, is_active } = req.body || {};
  if (!Number.isInteger(pct) || pct < 1 || pct > 100) throw new HttpError(400, 'ເປີເຊັນຕ້ອງເປັນເລກເຕັມ 1-100');
  await pool.query(
    'INSERT INTO promos (code, pct, is_active) VALUES (?,?,?) ON DUPLICATE KEY UPDATE pct = VALUES(pct), is_active = VALUES(is_active)',
    [code, pct, is_active === false ? 0 : 1]);
  res.json({ code, pct, is_active: is_active === false ? 0 : 1 });
}));

/* ======================= ບັນຊີຮັບເງິນ (ແອັດມິນ) ======================= */

router.put('/settings', admin, wrap(async (req, res) => {
  const { bank, account_name, account_no, qr_url } = req.body || {};
  if (!isStr(bank, 1, 100) || !isStr(account_name, 1, 150) || !isStr(account_no, 1, 50)) {
    throw new HttpError(400, 'ກະລຸນາໃສ່ທະນາຄານ, ຊື່ບັນຊີ ແລະເລກບັນຊີ');
  }
  await pool.query(
    `INSERT INTO settings (id, bank, account_name, account_no, qr_url) VALUES (1,?,?,?,?)
     ON DUPLICATE KEY UPDATE bank = VALUES(bank), account_name = VALUES(account_name),
                             account_no = VALUES(account_no), qr_url = VALUES(qr_url)`,
    [bank.trim(), account_name.trim(), account_no.trim(), qr_url ? String(qr_url).slice(0, 2000) : null]);
  res.json({ ok: true });
}));

/* ======================= ຜູ້ໃຊ້ (ແອັດມິນ) ======================= */

router.get('/users', admin, wrap(async (_req, res) => {
  const [rows] = await pool.query('SELECT id, username, role, name, phone, is_active, created_at FROM users ORDER BY id');
  res.json(rows);
}));

router.post('/users', admin, wrap(async (req, res) => {
  const { username, password, role, name, phone } = req.body || {};
  if (!isStr(username, 3, 50) || !/^[A-Za-z0-9_.-]+$/.test(username)) throw new HttpError(400, 'ຊື່ຜູ້ໃຊ້ບໍ່ຖືກຕ້ອງ');
  if (!isStr(password, 8, 72)) throw new HttpError(400, 'ລະຫັດຜ່ານຕ້ອງຢ່າງໜ້ອຍ 8 ໂຕ');
  if (!['admin', 'staff', 'customer'].includes(role)) throw new HttpError(400, 'ສິດບໍ່ຖືກຕ້ອງ');
  if (!isStr(name, 1, 100)) throw new HttpError(400, 'ກະລຸນາໃສ່ຊື່');
  try {
    const [r] = await pool.query(
      'INSERT INTO users (username, password_hash, role, name, phone) VALUES (?,?,?,?,?)',
      [username.trim(), await bcrypt.hash(password, 12), role, name.trim(), phone ? String(phone).trim() : null]);
    res.status(201).json({ id: r.insertId, username: username.trim(), role, name: name.trim() });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'ຊື່ຜູ້ໃຊ້ນີ້ມີແລ້ວ');
    throw e;
  }
}));

router.put('/users/:id/active', admin, wrap(async (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(400, 'ລະຫັດບໍ່ຖືກຕ້ອງ');
  if (id === req.user.id) throw new HttpError(400, 'ບໍ່ສາມາດປິດບັນຊີຂອງຕົນເອງ');
  const active = req.body && req.body.is_active === false ? 0 : 1;
  const [r] = await pool.query('UPDATE users SET is_active = ? WHERE id = ?', [active, id]);
  if (!r.affectedRows) throw new HttpError(404, 'ບໍ່ພົບຜູ້ໃຊ້');
  res.json({ id, is_active: active });
}));

// ⬅ NEW: admin ຕັ້ງລະຫັດໃໝ່ໃຫ້ຜູ້ໃຊ້ທີ່ລືມລະຫັດ
router.put('/users/:id/password', admin, wrap(async (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(400, 'ລະຫັດບໍ່ຖືກຕ້ອງ');
  const { password } = req.body || {};
  if (!isStr(password, 8, 72)) throw new HttpError(400, 'ລະຫັດຜ່ານຕ້ອງ 8-72 ໂຕ');
  const [r] = await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(password, 12), id]);
  if (!r.affectedRows) throw new HttpError(404, 'ບໍ່ພົບຜູ້ໃຊ້');
  res.json({ id, ok: true });
}));

module.exports = router;