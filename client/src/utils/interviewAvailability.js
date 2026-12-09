// Giờ rảnh nhận phỏng vấn của người phỏng vấn (cùng quy ước với server/src/utils/interviewAvailability.js)
//  - null: chưa đặt giờ rảnh → mọi khung giờ đều mở
//  - { weekly: { '0'..'6': ['08:00', ...] }, dates: { 'YYYY-MM-DD': [...] } }
//      weekly: ô 30 phút rảnh theo thứ (0 = Chủ nhật, giống Date.getDay())
//      dates : chỉnh tay cho một ngày cụ thể, thay hẳn lịch mặc định của ngày đó ([] = nghỉ cả ngày)

export const CELL_MIN = 30;

const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const toHHMM = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// Các ô từ `from` đến trước `to`, vd. rangeCells('08:00', '09:30') = ['08:00', '08:30', '09:00']
export const rangeCells = (from, to) => {
  const out = [];
  for (let m = toMin(from); m < toMin(to); m += CELL_MIN) out.push(toHHMM(m));
  return out;
};

// Lưới hiển thị khi đặt giờ rảnh: 08:00 → 22:00, chia theo buổi
export const AVAILABILITY_SECTIONS = [
  { label: 'Sáng', cells: rangeCells('08:00', '12:00') },
  { label: 'Chiều', cells: rangeCells('12:00', '18:00') },
  { label: 'Tối', cells: rangeCells('18:00', '22:00') },
];

// Thứ tự hiển thị T2 → CN (key theo Date.getDay())
export const WEEKDAYS = [
  { key: '1', short: 'T2', long: 'Thứ Hai' },
  { key: '2', short: 'T3', long: 'Thứ Ba' },
  { key: '3', short: 'T4', long: 'Thứ Tư' },
  { key: '4', short: 'T5', long: 'Thứ Năm' },
  { key: '5', short: 'T6', long: 'Thứ Sáu' },
  { key: '6', short: 'T7', long: 'Thứ Bảy' },
  { key: '0', short: 'CN', long: 'Chủ nhật' },
];

export const OFFICE_HOURS = [...rangeCells('08:00', '11:30'), ...rangeCells('13:30', '17:30')];
export const EVENING_HOURS = rangeCells('19:00', '21:00');

export const emptyAvailability = () => ({
  weekly: Object.fromEntries(WEEKDAYS.map((d) => [d.key, []])),
  dates: {},
});

export const dowOf = (dateStr) => String(new Date(`${dateStr}T00:00:00`).getDay());

export const hasOverride = (availability, dateStr) =>
  !!availability?.dates && Object.prototype.hasOwnProperty.call(availability.dates, dateStr);

// Các ô rảnh của một ngày (chỉnh tay nếu có, không thì theo lịch mặc định của thứ đó); null = không giới hạn
export function cellsForDate(availability, dateStr) {
  if (!availability) return null;
  if (hasOverride(availability, dateStr)) return availability.dates[dateStr] || [];
  return availability.weekly?.[dowOf(dateStr)] || [];
}

// Ca bắt đầu lúc timeStr, dài durationMin phút có nằm trọn trong giờ rảnh không
export function isSlotAvailable(availability, dateStr, timeStr, durationMin) {
  const cells = cellsForDate(availability, dateStr);
  if (!cells) return true;
  const set = new Set(cells);
  const start = toMin(timeStr);
  const end = start + (Number(durationMin) || 30);
  if (end > 24 * 60) return false;
  for (let m = Math.floor(start / CELL_MIN) * CELL_MIN; m < end; m += CELL_MIN) {
    if (!set.has(toHHMM(m))) return false;
  }
  return true;
}

// ['08:00','08:30','13:30'] → '08:00–09:00, 13:30–14:00'
export function formatCells(cells) {
  const sorted = [...new Set(cells || [])].sort();
  if (!sorted.length) return 'Nghỉ';
  const ranges = [];
  for (const c of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && last.end === toMin(c)) last.end += CELL_MIN;
    else ranges.push({ start: toMin(c), end: toMin(c) + CELL_MIN });
  }
  return ranges.map((r) => `${toHHMM(r.start)}–${toHHMM(r.end)}`).join(', ');
}

// Tóm tắt lịch mặc định: gộp các thứ có cùng giờ, vd. [{ days: 'T2–T6', text: '08:00–11:30, 13:30–17:30' }, { days: 'T7, CN', text: 'Nghỉ' }]
export function summarizeWeekly(availability) {
  if (!availability) return [];
  const groups = [];
  WEEKDAYS.forEach((d, idx) => {
    const text = formatCells(availability.weekly?.[d.key]);
    const g = groups.find((x) => x.text === text);
    if (g) g.idx.push(idx);
    else groups.push({ text, idx: [idx] });
  });
  const label = (idx) => {
    const runs = [];
    idx.forEach((i) => {
      const run = runs[runs.length - 1];
      if (run && run[1] === i - 1) run[1] = i;
      else runs.push([i, i]);
    });
    return runs
      .map(([a, b]) => (b - a >= 2 ? `${WEEKDAYS[a].short}–${WEEKDAYS[b].short}` : a === b ? WEEKDAYS[a].short : `${WEEKDAYS[a].short}, ${WEEKDAYS[b].short}`))
      .join(', ');
  };
  return groups.map((g) => ({ days: label(g.idx), text: g.text, off: g.text === 'Nghỉ' }));
}

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Các ngày đã chỉnh tay từ hôm nay trở đi
export const upcomingOverrides = (availability) =>
  Object.keys(availability?.dates || {})
    .filter((d) => d >= todayStr())
    .sort()
    .map((date) => ({ date, cells: availability.dates[date] || [] }));

// Trước khi lưu: bỏ ngày đã qua và các ngày chỉnh tay nhưng giống hệt lịch mặc định
export function cleanForSave(availability) {
  const weekly = Object.fromEntries(WEEKDAYS.map((d) => [d.key, [...new Set(availability.weekly?.[d.key] || [])].sort()]));
  const dates = {};
  for (const { date, cells } of upcomingOverrides(availability)) {
    const sorted = [...new Set(cells)].sort();
    if (sorted.join() !== weekly[dowOf(date)].join()) dates[date] = sorted;
  }
  return { weekly, dates };
}

export const countOpenCells = (availability) =>
  WEEKDAYS.reduce((n, d) => n + (availability?.weekly?.[d.key]?.length || 0), 0) +
  upcomingOverrides(availability).reduce((n, o) => n + o.cells.length, 0);
