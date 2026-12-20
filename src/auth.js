'use strict';
const jwt = require('jsonwebtoken');
const pool = require('./db');
const { HttpError, wrap } = require('./http');

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error('JWT_SECRET ຕ້ອງຕັ້ງໃນ .env ແລະຍາວຢ່າງໜ້ອຍ 32 ໂຕອັກສອນ');
  return s;
}

function signToken(user) {
  return jwt.sign({ sub: user.id }, secret(), { expiresIn: process.env.JWT_EXPIRES_IN || '12h' });
}

/** ຕ້ອງລັອກອິນ. ກວດຜູ້ໃຊ້ຈາກ DB ທຸກຄັ້ງ ເພື່ອໃຫ້ການປິດບັນຊີ/ປ່ຽນສິດມີຜົນທັນທີ */
const requireAuth = wrap(async (req, _res, next) => {
  const h = req.headers.authorization || '';
  const m = /^Bearer (.+)$/.exec(h);
  if (!m) throw new HttpError(401, 'ກະລຸນາເຂົ້າສູ່ລະບົບ');
  let payload;
  try {
    payload = jwt.verify(m[1], secret());
  } catch {
    throw new HttpError(401, 'ການເຂົ້າສູ່ລະບົບໝົດອາຍຸ ຫຼືບໍ່ຖືກຕ້ອງ');
  }
  const [rows] = await pool.query(
    'SELECT id, username, role, name, phone, is_active FROM users WHERE id = ?', [payload.sub]);
  const u = rows[0];
  if (!u || !u.is_active) throw new HttpError(401, 'ບັນຊີນີ້ຖືກປິດ ຫຼືບໍ່ມີ');
  req.user = u;
  next();
});

const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return next(new HttpError(403, 'ບໍ່ມີສິດເຂົ້າເຖິງ'));
  }
  next();
};

const isStaff = (u) => u.role === 'staff' || u.role === 'admin';

module.exports = { signToken, requireAuth, requireRole, isStaff };