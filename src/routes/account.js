'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../db');
const { HttpError, wrap, isStr } = require('../http');
const { requireAuth } = require('../auth');

const router = express.Router();
router.use(requireAuth);

// ກັນເດົາລະຫັດເກົ່າ: ຜິດ 5 ເທື່ອ ລໍ 15 ນາທີ (ເກັບໃນຄວາມຈຳ, ລ້າງເມື່ອ restart)
const tries = new Map();
function throttle(id) {
  const now = Date.now();
  let t = tries.get(id);
  if (!t || t.reset < now) { t = { n: 0, reset: now + 15 * 60 * 1000 }; tries.set(id, t); }
  if (t.n >= 5) throw new HttpError(429, 'ລອງຜິດຫຼາຍເກີນໄປ ກະລຸນາລໍ 15 ນາທີ');
  return t;
}

router.post('/password', wrap(async (req, res) => {
  const { old_password, new_password } = req.body || {};
  if (!isStr(old_password, 1, 72)) throw new HttpError(400, 'ກະລຸນາໃສ່ລະຫັດເກົ່າ');
  if (!isStr(new_password, 8, 72)) throw new HttpError(400, 'ລະຫັດໃໝ່ຕ້ອງ 8-72 ໂຕ');
  if (old_password === new_password) throw new HttpError(400, 'ລະຫັດໃໝ່ຕ້ອງຕ່າງຈາກລະຫັດເກົ່າ');
  const t = throttle(req.user.id);
  const [[u]] = await pool.query('SELECT password_hash FROM users WHERE id = ? AND is_active = 1', [req.user.id]);
  if (!u) throw new HttpError(401, 'ບັນຊີບໍ່ສາມາດໃຊ້ງານໄດ້');
  if (!(await bcrypt.compare(old_password, u.password_hash))) {
    t.n++;
    throw new HttpError(400, 'ລະຫັດເກົ່າບໍ່ຖືກຕ້ອງ'); // 400 (ບໍ່ແມ່ນ 401) ເພື່ອບໍ່ໃຫ້ໜ້າເວັບ logout ເອງ
  }
  await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(new_password, 12), req.user.id]);
  tries.delete(req.user.id);
  res.json({ ok: true });
}));

module.exports = router;