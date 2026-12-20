'use strict';
// ຟັງຊັນບໍລິສຸດ (ບໍ່ແຕະຖານຂໍ້ມູນ) ເພື່ອທົດສອບງ່າຍ

const OPEN_HOUR = 8;   // ຊົ່ວໂມງແຣກທີ່ຈອງໄດ້
const LAST_HOUR = 21;  // ຊົ່ວໂມງສຸດທ້າຍທີ່ຈອງໄດ້ (21:00-22:00)

/** ເວລາປະຈຸບັນໃນລາວ: { date: 'YYYY-MM-DD', hour: 0-23 } */
function laosNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Vientiane',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

/** ກວດ ແລະ ເຮັດໃຫ້ hours ເປັນ array ຂອງເລກເຕັມ 8..21 ບໍ່ຊ້ຳ ລຽງນ້ອຍ→ໃຫຍ່. ຄືນ null ຖ້າບໍ່ຖືກ */
function normalizeHours(hours) {
  if (!Array.isArray(hours) || hours.length === 0 || hours.length > LAST_HOUR - OPEN_HOUR + 1) return null;
  const set = new Set();
  for (const h of hours) {
    if (!Number.isInteger(h) || h < OPEN_HOUR || h > LAST_HOUR) return null;
    set.add(h);
  }
  return [...set].sort((a, b) => a - b);
}

/** ກວດຮູບແບບວັນທີ YYYY-MM-DD ແລະວ່າເປັນວັນທີທີ່ມີຢູ່ຈິງ */
function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** ຈຳນວນວັນລະຫວ່າງສອງວັນທີ (b - a) */
function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

/** ຄິດລາຄາ: gross, ສ່ວນຫຼຸດ, total (ເປັນກີບ ເລກເຕັມ ປັດລົງສ່ວນຫຼຸດ) */
function calcPrice(pricePerHour, hoursCount, pct = 0) {
  const gross = pricePerHour * hoursCount;
  const discount = Math.floor((gross * pct) / 100);
  return { gross, discount, total: gross - discount };
}

/** ເລກການຈອງ ເຊັ່ນ LX261210-001 */
function makeBookingId(dateStr, seq) {
  const [y, m, d] = dateStr.split('-');
  return `LX${y.slice(2)}${m}${d}-${String(seq).padStart(3, '0')}`;
}

module.exports = {
  OPEN_HOUR, LAST_HOUR, laosNow, normalizeHours, isValidDate, daysBetween, calcPrice, makeBookingId,
};