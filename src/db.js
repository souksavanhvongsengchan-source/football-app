'use strict';
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'football',
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4',
  dateStrings: true,        // DATE/DATETIME ຄືນເປັນຂໍ້ຄວາມ ບໍ່ໃຫ້ timezone ປ່ຽນວັນ
  decimalNumbers: true,
  supportBigNumbers: true,
  bigNumberStrings: false,
});

// ທຸກ connection ໃຊ້ເວລາລາວ (+07:00) ເພື່ອໃຫ້ NOW(), expires_at ແລະເລກການຈອງຕົງກັນ
pool.pool.on('connection', (conn) => {
  conn.query("SET time_zone = '+07:00'");
});

module.exports = pool;