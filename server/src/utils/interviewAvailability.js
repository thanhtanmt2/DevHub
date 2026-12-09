const AppError = require('./AppError');

// ─────────────────────────────────────────────────────────────────────────────
// Giờ rảnh nhận phỏng vấn của người phỏng vấn (cột interviewers.availability, JSONB)
//  - null: chưa đặt giờ rảnh → mọi khung giờ đều mở (như trước khi có tính năng này)
//  - { weekly, dates }:
//      weekly: { '0'..'6': ['08:00', '08:30', ...] }  ô 30 phút rảnh theo thứ trong tuần (0 = Chủ nhật, giống Date.getDay())
//      dates:  { 'YYYY-MM-DD': [...] }                 chỉnh tay cho một ngày cụ thể, thay hẳn lịch mặc định của ngày đó ([] = nghỉ cả ngày)
// Một ca phỏng vấn chỉ hợp lệ khi mọi ô 30 phút mà ca đó chiếm đều nằm trong giờ rảnh.
// Giờ luôn tính theo giờ Việt Nam để không lệch khi server chạy ở múi giờ khác.
// ─────────────────────────────────────────────────────────────────────────────

const TZ = 'Asia/Ho_Chi_Minh';
const CELL_MIN = 30;
const CELL_RE = /^([01]\d|2[0-3]):(00|30)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DATES = 180;

const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const partsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  weekday: 'short',
});

// Ngày (YYYY-MM-DD), số phút từ 0h và thứ trong tuần của một thời điểm, theo giờ Việt Nam
function vnParts(ms) {
  const p = Object.fromEntries(partsFormatter.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
    dow: WEEKDAY_INDEX[p.weekday],
  };
}

const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const cleanCells = (list) =>
  Array.isArray(list) ? [...new Set(list.filter((c) => typeof c === 'string' && CELL_RE.test(c)))].sort() : [];

// Chuẩn hoá dữ liệu gửi lên: bỏ ô sai định dạng, bỏ các ngày chỉnh tay đã qua
function normalizeAvailability(input) {
  if (input === null) return null;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError('Dữ liệu giờ rảnh không hợp lệ', 400);
  }
  const weekly = {};
  for (let d = 0; d < 7; d++) weekly[d] = cleanCells(input.weekly?.[d]);

  const today = vnParts(Date.now()).date;
  const dates = {};
  Object.entries(input.dates && typeof input.dates === 'object' ? input.dates : {})
    .filter(([day]) => DATE_RE.test(day) && !isNaN(Date.parse(day)) && day >= today)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, MAX_DATES)
    .forEach(([day, cells]) => {
      dates[day] = cleanCells(cells);
    });
  return { weekly, dates };
}

function cellsForDay(availability, date, dow) {
  if (availability.dates && Object.prototype.hasOwnProperty.call(availability.dates, date)) {
    return availability.dates[date] || [];
  }
  return availability.weekly?.[dow] || [];
}

// Ca [start, start + duration) có nằm trọn trong giờ rảnh không (chưa đặt giờ rảnh → luôn đúng)
function isWithinAvailability(availability, startMs, durationMin) {
  if (!availability) return true;
  const { date, minutes, dow } = vnParts(startMs);
  const end = minutes + durationMin;
  if (end > 24 * 60) return false;
  const cells = new Set(cellsForDay(availability, date, dow));
  for (let m = Math.floor(minutes / CELL_MIN) * CELL_MIN; m < end; m += CELL_MIN) {
    if (!cells.has(toHHMM(m))) return false;
  }
  return true;
}

function assertWithinAvailability(interviewer, startMs, durationMin, { forCandidate = false } = {}) {
  if (isWithinAvailability(interviewer?.availability, startMs, durationMin)) return;
  throw new AppError(
    forCandidate
      ? `Khung giờ này nằm ngoài giờ rảnh của người phỏng vấn "${interviewer.name}". Vui lòng chọn khung giờ còn mở trên lịch.`
      : `Khung giờ này nằm ngoài giờ rảnh mà "${interviewer.name}" đã đặt. Hãy chọn giờ khác hoặc mở thêm giờ rảnh cho ngày này.`,
    409
  );
}

module.exports = { normalizeAvailability, isWithinAvailability, assertWithinAvailability, vnParts };
