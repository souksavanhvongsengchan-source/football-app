'use strict';
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../src/db');
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

(async () => {
  // use the same charset/collation as bookings.id so the join works
  const [[c]] = await pool.query("SELECT CHARACTER_SET_NAME cs, COLLATION_NAME co FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings' AND COLUMN_NAME = 'id'");
  if (!/^\w+$/.test(c.cs) || !/^\w+$/.test(c.co)) throw new Error('unexpected collation');
  await pool.query(`CREATE TABLE IF NOT EXISTS booking_slip_images (
    booking_id VARCHAR(32) CHARACTER SET ${c.cs} COLLATE ${c.co} NOT NULL PRIMARY KEY,
    mime VARCHAR(50) NOT NULL,
    size_bytes INT NOT NULL,
    image MEDIUMBLOB NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  const [rows] = await pool.query('SELECT id, slip_url FROM bookings WHERE slip_url IS NOT NULL');
  let ok = 0;
  const missing = [];
  for (const r of rows) {
    const file = path.join(__dirname, '..', 'uploads', path.basename(r.slip_url));
    if (!fs.existsSync(file)) { missing.push(r.id); continue; }
    const buf = fs.readFileSync(file);
    const mime = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    await pool.query(
      'INSERT INTO booking_slip_images (booking_id, mime, size_bytes, image) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE mime = VALUES(mime), size_bytes = VALUES(size_bytes), image = VALUES(image)',
      [r.id, mime, buf.length, buf]);
    ok++;
  }
  await pool.query(`CREATE OR REPLACE VIEW v_booking_slips AS
    SELECT b.id, b.customer_name, b.status, b.total, b.deposit, b.created_at, s.mime, s.size_bytes, s.image
    FROM bookings b JOIN booking_slip_images s ON s.booking_id = b.id`);
  console.log('imported', ok, 'of', rows.length, missing.length ? '| missing files: ' + missing.join(', ') : '');
  await pool.end();
})().catch((e) => { console.error('ERROR', e.message); process.exit(1); });
