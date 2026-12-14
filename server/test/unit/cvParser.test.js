const { normalizeDate, normalizePhone, normalizeUrl, normName } = require('../../src/utils/cvParser');

describe('Chuẩn hóa dữ liệu đọc từ CV', () => {
  test.each([
    ['2024', '2024-01-01'],
    ['2024-3', '2024-03-01'],
    ['2024-03-15', '2024-03-15'],
    ['2024-13', null],
    ['1950', null],
    ['hiện tại', null],
    [null, null],
  ])('ngày "%s" → %s', (input, expected) => {
    expect(normalizeDate(input)).toBe(expected);
  });

  test.each([
    ['+84 912 345 678', '0912345678'],
    ['84912345678', '0912345678'],
    ['(091) 234-5678', '0912345678'],
    ['', ''],
  ])('số điện thoại "%s" → "%s"', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  test('thêm https:// khi thiếu', () => {
    expect(normalizeUrl('github.com/abc')).toBe('https://github.com/abc');
    expect(normalizeUrl('http://abc.vn')).toBe('http://abc.vn');
    expect(normalizeUrl('   ')).toBe('');
  });

  test('so khớp tên bỏ qua dấu, hoa thường và ký tự đặc biệt', () => {
    expect(normName('Công ty Đại Phát (TP.HCM)')).toBe('cong ty dai phat tp hcm');
  });
});
