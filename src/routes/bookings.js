'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const pool = require('../db');
const { HttpError, wrap, isStr, toId, parseHours } = require('../http');
const { requireAuth, isStaff } = require('../auth');
const S = require('../bookingService');
const { notifyTelegram } = require('../notify');

const router = express.Router();
router.use(requireAuth);

const UPLOAD_DIR = path.join(__dirname, '..', '..', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${EXT[file.mimetype] || ''}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    EXT[file.mimetype] ? cb(null, true) : cb(new HttpError(400, 'ອັບໂຫຼດໄດ້ສະເພາະຮູບ JPG, PNG, WEBP')),
});

/** ໂຫຼດການຈອງ ແລະກວດສິດ: ເຈົ້າຂອງ ຫຼືພະນັກງານ */
async function loadOwned(req) {
  const b = await S.getBooking(String(req.params.id));
  if (!b) throw new HttpError(404, 'ບໍ່ພົບການຈອງນີ້');
  if (b.user_id !== req.user.id && !isStaff(req.user)) throw new HttpError(404, 'ບໍ່ພົບການຈອງນີ້');
  return b;
}

// ສ້າງການຈອງ (ລູກຄ້າ)
router.post('/', wrap(async (req, res) => {
  const { field_id, date, hours, promo_code, customer_name, phone } = req.body || {};
  const fieldId = toId(field_id);
  if (!fieldId) throw new HttpError(400, 'ກະລຸນາເລືອກເດີ່ນ');
  const name = isStr(customer_name, 1, 100) ? customer_name.trim() : req.user.name;
  const tel = isStr(phone, 6, 20) ? phone.trim() : req.user.phone;
  if (!tel) throw new HttpError(400, 'ກະລຸນາໃສ່ເບີໂທ');

  const id = await S.createBooking({
    userId: req.user.id, customerName: name, phone: tel, fieldId, date,
    hours: parseHours(hours), promoCode: promo_code,
  });
  const booking = S.present(await S.getBooking(id));
  notifyTelegram(
    `⚽ ມີການຈອງໃໝ່: ${booking.id}\n` +
    `ເດີ່ນ: ${booking.field_name || booking.field_id}\n` +
    `ລູກຄ້າ: ${booking.customer_name} (${booking.phone})\n` +
    `ວັນທີ: ${booking.date} · ເວລາ: ${(booking.hours || []).map(h => `${String(h).padStart(2, '0')}:00`).join(', ')}\n` +
    `ຍອດລວມ: ${Number(booking.total).toLocaleString()} ກີບ`
  );
  res.status(201).json(booking);
}));

// ການຈອງຂອງຂ້ອຍ
router.get('/mine', wrap(async (req, res) => {
  await S.expireOverdue();
  const [rows] = await pool.query(
    `SELECT b.*, f.name AS field_name FROM bookings b JOIN fields f ON f.id = b.field_id
      WHERE b.user_id = ? ORDER BY b.created_at DESC LIMIT 100`, [req.user.id]);
  res.json(rows.map(S.present));
}));

router.get('/:id', wrap(async (req, res) => {
  await S.expireOverdue();
  res.json(S.present(await loadOwned(req)));
}));

// ອັບໂຫຼດສະລິບ → ລໍຖ້າພະນັກງານຢືນຢັນ
router.post('/:id/slip', upload.single('slip'), wrap(async (req, res) => {
  const cleanup = () => { if (req.file) fs.unlink(req.file.path, () => {}); };
  try {
    if (!req.file) throw new HttpError(400, 'ກະລຸນາແນບຮູບສະລິບ (ຊື່ຟິວ slip)');
    await S.expireOverdue();
    const b = await loadOwned(req);
    if (b.status !== 'unpaid') throw new HttpError(409, 'ການຈອງນີ້ບໍ່ຢູ່ໃນສະຖານະລໍຖ້າຈ່າຍເງິນ ຫຼືໝົດເວລາແລ້ວ');
    const url = `/uploads/${req.file.filename}`;
    const [r] = await pool.query(
      "UPDATE bookings SET status = 'pending', method = 'slip', slip_url = ? WHERE id = ? AND status = 'unpaid'",
      [url, b.id]);
    if (!r.affectedRows) throw new HttpError(409, 'ການຈອງນີ້ໝົດເວລາແລ້ວ');
    const updated = S.present(await S.getBooking(b.id));
    notifyTelegram(`🧾 ລູກຄ້າສົ່ງສະລິບແລ້ວ: ${updated.id}\nລູກຄ້າ: ${updated.customer_name} (${updated.phone})\nກະລຸນາກວດສອບ ແລະ ຢືນຢັນ`);
    res.json(updated);
  } catch (e) { cleanup(); throw e; }
}));

// ເລືອກຈ່າຍທີ່ເຄົາເຕີ
router.post('/:id/counter', wrap(async (req, res) => {
  await S.expireOverdue();
  const b = await loadOwned(req);
  const [r] = await pool.query(
    "UPDATE bookings SET status = 'pending', method = 'counter' WHERE id = ? AND status = 'unpaid'", [b.id]);
  if (!r.affectedRows) throw new HttpError(409, 'ການຈອງນີ້ບໍ່ຢູ່ໃນສະຖານະລໍຖ້າຈ່າຍເງິນ ຫຼືໝົດເວລາແລ້ວ');
  const updated = S.present(await S.getBooking(b.id));
  notifyTelegram(`💵 ລູກຄ້າເລືອກຈ່າຍທີ່ເຄົາເຕີ: ${updated.id}\nລູກຄ້າ: ${updated.customer_name} (${updated.phone})`);
  res.json(updated);
}));

// ຍົກເລີກ: ລູກຄ້າຍົກເລີກໄດ້ສະເພາະກ່ອນຢືນຢັນ; ພະນັກງານຍົກເລີກໄດ້ທຸກສະຖານະ
router.post('/:id/cancel', wrap(async (req, res) => {
  const b = await loadOwned(req);
  if (b.status === 'cancelled') throw new HttpError(409, 'ການຈອງນີ້ຖືກຍົກເລີກແລ້ວ');
  if (b.status === 'confirmed' && !isStaff(req.user)) {
    throw new HttpError(403, 'ການຈອງທີ່ຢືນຢັນແລ້ວ ກະລຸນາຕິດຕໍ່ເຈົ້າໜ້າທີ່ເພື່ອຍົກເລີກ');
  }
  await pool.query("UPDATE bookings SET status = 'cancelled' WHERE id = ? AND status <> 'cancelled'", [b.id]);
  res.json(S.present(await S.getBooking(b.id)));
}));

module.exports = router;