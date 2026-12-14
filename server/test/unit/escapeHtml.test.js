const { escapeHtml, safeHref } = require('../../src/utils/escapeHtml');

describe('escapeHtml', () => {
  test('đổi mọi ký tự HTML nguy hiểm', () => {
    expect(escapeHtml(`<img src="x" onerror='a&b'>`)).toBe('&lt;img src=&quot;x&quot; onerror=&#39;a&amp;b&#39;&gt;');
  });
  test('null và undefined thành chuỗi rỗng', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });
});

describe('safeHref', () => {
  test('giữ liên kết http và https', () => {
    expect(safeHref(' https://meet.google.com/abc ')).toBe('https://meet.google.com/abc');
  });
  test.each(['javascript:alert(1)', 'data:text/html,x', '//evil.com', ''])('chặn "%s"', (url) => {
    expect(safeHref(url)).toBe('');
  });
});
