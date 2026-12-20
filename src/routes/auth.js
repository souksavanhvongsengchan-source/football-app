'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const pool = require('../db');
const { HttpError, wrap, isStr } = require('../http');
const { signToken, requireAuth } = require('../auth');

const router = express.Router();

// ກັນເດົາລະຫັດ: 10 ຄັ້ງ / 15 ນາທີ ຕໍ່ IP
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  message: { error: 'ພະຍາຍາມຫຼາຍເກີນໄປ ກະລຸນາລອງໃໝ່ພາຍຫຼັງ' } });

const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);

router.post('/register', limiter, wrap(async (req, res) => {
  const { username, password, name, phone } = req.body || {};
  if (!isStr(username, 3, 50) || !/^[A-Za-z0-9_.-]+$/.test(username)) {
    throw new HttpError(400, 'ຊື່ຜູ້ໃຊ້ຕ້ອງ 3-50 ໂຕ (ຕົວອັກສອນອັງກິດ, ເລກ, _ . -)');
  }
  if (!isStr(password, 8, 72)) throw new HttpError(400, 'ລະຫັດຜ່ານຕ້ອງຢ່າງໜ້ອຍ 8 ໂຕ');
  if (!isStr(name, 1, 100)) throw new HttpError(400, 'ກະລຸນາໃສ່ຊື່');
  if (phone != null && !isStr(phone, 6, 20)) throw new HttpError(400, 'ເບີໂທບໍ່ຖືກຕ້ອງ');

  const hash = await bcrypt.hash(password, 12);
  try {
    const [r] = await pool.query(
      "INSERT INTO users (username, password_hash, role, name, phone) VALUES (?,?, 'customer', ?, ?)",
      [username.trim(), hash, name.trim(), phone ? phone.trim() : null]);
    const user = { id: r.insertId };
    res.status(201).json({ token: signToken(user), user: { id: r.insertId, username: username.trim(), role: 'customer', name: name.trim() } });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'ຊື່ຜູ້ໃຊ້ນີ້ມີຄົນໃຊ້ແລ້ວ');
    throw e;
  }
}));

router.post('/login', limiter, wrap(async (req, res) => {
  const { username, password } = req.body || {};
  if (!isStr(username, 1, 50) || !isStr(password, 1, 72)) throw new HttpError(400, 'ກະລຸນາໃສ່ຊື່ຜູ້ໃຊ້ ແລະລະຫັດຜ່ານ');
  const [rows] = await pool.query(
    'SELECT id, username, password_hash, role, name, is_active FROM users WHERE username = ?', [username.trim()]);
  const u = rows[0];
  // ເຮັດ bcrypt ສະເໝີ ເພື່ອບໍ່ໃຫ້ເດົາໄດ້ວ່າຊື່ຜູ້ໃຊ້ມີຢູ່ຈາກເວລາຕອບ
  const ok = await bcrypt.compare(password, u ? u.password_hash : DUMMY_HASH);
  if (!u || !ok || !u.is_active) throw new HttpError(401, 'ຊື່ຜູ້ໃຊ້ ຫຼືລະຫັດຜ່ານບໍ່ຖືກຕ້ອງ');
  res.json({ token: signToken(u), user: { id: u.id, username: u.username, role: u.role, name: u.name } });
}));

router.get('/me', requireAuth, (req, res) => {
  const { id, username, role, name, phone } = req.user;
  res.json({ id, username, role, name, phone });
});

module.exports = router;