// KPI-04: ca phỏng vấn ngoài giờ rảnh của người phỏng vấn phải bị chặn
const { normalizeAvailability, isWithinAvailability, assertWithinAvailability, vnParts } = require('../../src/utils/interviewAvailability');

// 2030-01-07 là thứ Hai (giờ Việt Nam)
const MONDAY = '2030-01-07';
const at = (hhmm, day = MONDAY) => new Date(`${day}T${hhmm}:00+07:00`).getTime();
const mondayMorning = { weekly: { 1: ['08:00', '08:30', '09:00', '09:30'] }, dates: {} };

describe('vnParts', () => {
  test('tính ngày, phút và thứ theo giờ Việt Nam chứ không theo UTC', () => {
    // 18:30 UTC Chủ nhật = 01:30 sáng thứ Hai ở Việt Nam
    expect(vnParts(Date.parse('2030-01-06T18:30:00Z'))).toEqual({ date: MONDAY, minutes: 90, dow: 1 });
  });
});

describe('isWithinAvailability', () => {
  test('chưa đặt giờ rảnh thì mọi khung giờ đều mở', () => {
    expect(isWithinAvailability(null, at('23:00'), 30)).toBe(true);
  });

  test.each([
    ['đúng đầu khung rảnh', '08:00', 30, true],
    ['vừa khít cuối khung rảnh', '09:00', 60, true],
    ['bắt đầu lệch giờ nhưng vẫn nằm trọn trong khung', '08:15', 45, true],
    ['trước khung rảnh', '07:30', 30, false],
    ['bắt đầu trong khung nhưng kéo dài quá giờ', '09:30', 60, false],
    ['sau khung rảnh', '10:00', 30, false],
  ])('%s (%s, %i phút) → %s', (_name, time, duration, expected) => {
    expect(isWithinAvailability(mondayMorning, at(time), duration)).toBe(expected);
  });

  test('khoảng trống giữa hai khung rảnh không được tính là rảnh', () => {
    const split = { weekly: { 1: ['08:00', '09:00'] }, dates: {} };
    expect(isWithinAvailability(split, at('08:00'), 90)).toBe(false);
  });

  test('ngày khác thứ đã mở thì không rảnh', () => {
    expect(isWithinAvailability(mondayMorning, at('08:00', '2030-01-08'), 30)).toBe(false);
  });

  test('chỉnh tay theo ngày thay hẳn lịch tuần của ngày đó', () => {
    const custom = { ...mondayMorning, dates: { [MONDAY]: ['14:00'] } };
    expect(isWithinAvailability(custom, at('08:00'), 30)).toBe(false);
    expect(isWithinAvailability(custom, at('14:00'), 30)).toBe(true);
  });

  test('ngày được đánh dấu nghỉ (danh sách rỗng) thì không rảnh giờ nào', () => {
    expect(isWithinAvailability({ ...mondayMorning, dates: { [MONDAY]: [] } }, at('08:00'), 30)).toBe(false);
  });

  test('ca kéo qua nửa đêm bị từ chối', () => {
    const lateNight = { weekly: { 1: ['23:00', '23:30'] }, dates: {} };
    expect(isWithinAvailability(lateNight, at('23:30'), 60)).toBe(false);
  });
});

describe('assertWithinAvailability', () => {
  test('ngoài giờ rảnh thì ném lỗi 409 kèm tên người phỏng vấn', () => {
    const interviewer = { name: 'Lan', availability: mondayMorning };
    expect(() => assertWithinAvailability(interviewer, at('20:00'), 30)).toThrow(
      expect.objectContaining({ statusCode: 409, message: expect.stringContaining('Lan') })
    );
  });

  test('trong giờ rảnh thì không ném lỗi', () => {
    expect(() => assertWithinAvailability({ name: 'Lan', availability: mondayMorning }, at('08:00'), 30)).not.toThrow();
  });
});

describe('normalizeAvailability', () => {
  test('bỏ ô sai định dạng, bỏ trùng và sắp xếp lại', () => {
    const out = normalizeAvailability({ weekly: { 1: ['09:00', '08:00', '08:00', '8:15', '25:00', 7] } });
    expect(out.weekly[1]).toEqual(['08:00', '09:00']);
    expect(out.weekly[0]).toEqual([]);
  });

  test('bỏ các ngày chỉnh tay đã qua và ngày sai định dạng', () => {
    const out = normalizeAvailability({ dates: { '2001-01-01': ['08:00'], 'hôm nay': ['08:00'], '2099-01-01': ['08:00'] } });
    expect(Object.keys(out.dates)).toEqual(['2099-01-01']);
  });

  test('null nghĩa là xóa giờ rảnh, kiểu dữ liệu khác thì báo lỗi 400', () => {
    expect(normalizeAvailability(null)).toBeNull();
    expect(() => normalizeAvailability(['08:00'])).toThrow(expect.objectContaining({ statusCode: 400 }));
  });
});
