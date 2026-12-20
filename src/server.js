'use strict';
require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const multer = require('multer');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('ຜິດພາດ: ຕ້ອງຕັ້ງ JWT_SECRET ໃນ .env ໃຫ້ຍາວຢ່າງໜ້ອຍ 32 ໂຕອັກສອນ (ເບິ່ງ .env.example)');
  process.exit(1);
}

const pool = require('./db');
const { HttpError } = require('./http');

const app = express();
app.disable('x-powered-by');
// ຈຳນວນ proxy ທີ່ຢູ່ໜ້າ Node (Cloudflare ຢ່າງດຽວ = 1). ປ່ຽນໄດ້ດ້ວຍ TRUST_PROXY ໃນ .env
app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      'connect-src': ["'self'", 'data:', 'blob:'],       // ໜ້າຈ່າຍສົ່ງຮູບສະລິບທີ່ຫຍໍ້ແລ້ວ
      'img-src': ["'self'", 'data:', 'blob:', 'https:'], // QR ໃບບິນ + ຮູບ QR ທະນາຄານຈາກລິ້ງ
      'upgrade-insecure-requests': null,                 // ໃຫ້ເປີດຜ່ານ http://localhost ຫຼື IP ໄດ້
    },
  },
}));

// CORS: ຕອນ production ຖ້າບໍ່ໄດ້ຕັ້ງ CORS_ORIGINS ຈະບໍ່ອະນຸຍາດໂດເມນອື່ນ
const origins = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const isProd = process.env.NODE_ENV === 'production';
app.use(cors(origins.length ? { origin: origins } : { origin: isProd ? false : '*' }));
app.use(express.json({ limit: '100kb' }));

// ບັນທຶກທຸກຄຳຂໍ /api ໃນ terminal (ບໍ່ບັນທຶກ body ຈຶ່ງບໍ່ເຫັນລະຫັດຜ່ານ). ປິດດ້ວຍ LOG=off ໃນ .env
app.use((req, res, next) => {
  if (process.env.LOG === 'off' || !req.originalUrl.startsWith('/api')) return next();
  const t = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    const c = res.statusCode;
    const color = c >= 500 ? '\x1b[31m' : c >= 400 ? '\x1b[33m' : '\x1b[32m';
    const who = req.user ? `${req.user.username || req.user.name || req.user.id}(${req.user.role})` : '-';
    const time = new Date().toLocaleTimeString('en-GB');
    console.log(`${time} ${color}${c}\x1b[0m ${req.method.padEnd(6)} ${req.originalUrl.split('?')[0]} ${ms.toFixed(0)}ms ${who}`);
  });
  next();
});

// ຂໍ້ມູນ API ບໍ່ຖືກເກັບໃນ cache ຂອງ browser
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// ຮູບສະລິບ (ຊື່ໄຟລ໌ສຸ່ມ ເດົາບໍ່ໄດ້). ຖ້າຢາກເຂັ້ມງວດກວ່ານີ້ ໃຫ້ປ່ຽນເປັນ route ທີ່ກວດສິດກ່ອນ
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads'), { index: false, dotfiles: 'deny' }));
app.use('/uploads', (_req, _res, next) => next(new HttpError(404, 'ບໍ່ພົບໄຟລ໌')));

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(503).json({ ok: false, error: 'ເຊື່ອມຕໍ່ຖານຂໍ້ມູນບໍ່ໄດ້' });
  }
});

app.use('/api', require('./routes/public'));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/bookings', require('./routes/bookings'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/account', require('./routes/account')); // ⬅ NEW: ປ່ຽນລະຫັດຜ່ານຂອງຕົນເອງ

// API ທີ່ບໍ່ມີ → 404 JSON
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'ບໍ່ພົບ API ນີ້')));

// ໜ້າເວັບ Vue ທີ່ build ແລ້ວ (ໂຟນເດີ public). ທຸກ path ອື່ນສົ່ງ index.html ໃຫ້ vue-router
const WEB = path.join(__dirname, '..', 'public');
app.use(express.static(WEB, { index: false }));
app.use((req, res, next) => (req.method === 'GET' ? res.sendFile(path.join(WEB, 'index.html'), (e) => e && next()) : next()));
app.use((_req, _res, next) => next(new HttpError(404, 'ບໍ່ພົບ')));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'ຮູບໃຫຍ່ເກີນ 5MB' : 'ອັບໂຫຼດໄຟລ໌ບໍ່ສຳເລັດ';
    return res.status(400).json({ error: msg });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON ບໍ່ຖືກຕ້ອງ' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'ຂໍ້ມູນໃຫຍ່ເກີນໄປ' });
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code });
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'ຄຳຂໍບໍ່ຖືກຕ້ອງ' });
  console.error(err);
  res.status(500).json({ error: 'ເກີດຂໍ້ຜິດພາດໃນລະບົບ' });
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Football API ຣັນທີ່ http://localhost:${port}  (ກວດ: /api/health)`));