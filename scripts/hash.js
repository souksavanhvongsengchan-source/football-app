'use strict';

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** ຫໍ່ handler ແບບ async ໃຫ້ error ໄປຫາ error middleware */
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const isStr = (v, min = 1, max = 255) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;

/** ແປງ id ໃນ URL ເປັນເລກເຕັມບວກ */
function toId(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function parseHours(v) {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try { return JSON.parse(v); } catch { return []; }
  }
  return [];
}

module.exports = { HttpError, wrap, isStr, toId, parseHours };