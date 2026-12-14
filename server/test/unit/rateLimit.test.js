// Giới hạn số lần thử (chống dò mật khẩu)
const { EventEmitter } = require('events');
const { rateLimit } = require('../../src/middleware/rateLimit');

// Gọi middleware một lần như Express gọi; handlerStatus là mã trạng thái mà route trả về nếu không bị chặn
function hit(limiter, { ip = '1.1.1.1', body = {}, handlerStatus = 200 } = {}) {
  const res = new EventEmitter();
  res.headers = {};
  res.statusCode = 200;
  res.set = (k, v) => { res.headers[k] = v; };
  res.status = (s) => { res.statusCode = s; return res; };
  res.json = (b) => { res.body = b; return res; };
  let passed = false;
  limiter({ ip, body }, res, () => { passed = true; });
  if (passed) res.statusCode = handlerStatus;
  res.emit('finish');
  return { passed, res };
}

describe('rateLimit', () => {
  afterEach(() => jest.useRealTimers());

  test('cho qua đến đúng giới hạn rồi trả 429 kèm Retry-After', () => {
    const limiter = rateLimit({ name: 'u1', windowMs: 60000, max: 3 });
    expect([1, 2, 3].map(() => hit(limiter).passed)).toEqual([true, true, true]);
    const { passed, res } = hit(limiter);
    expect(passed).toBe(false);
    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['Retry-After'])).toBeGreaterThan(0);
  });

  test('mỗi IP có bộ đếm riêng', () => {
    const limiter = rateLimit({ name: 'u2', windowMs: 60000, max: 1 });
    expect(hit(limiter, { ip: '1.1.1.1' }).passed).toBe(true);
    expect(hit(limiter, { ip: '1.1.1.1' }).passed).toBe(false);
    expect(hit(limiter, { ip: '2.2.2.2' }).passed).toBe(true);
  });

  test('failuresOnly: yêu cầu thành công không bị tính', () => {
    const limiter = rateLimit({ name: 'u3', windowMs: 60000, max: 2, failuresOnly: true });
    for (let i = 0; i < 5; i += 1) expect(hit(limiter, { handlerStatus: 200 }).passed).toBe(true);
    hit(limiter, { handlerStatus: 401 });
    hit(limiter, { handlerStatus: 401 });
    expect(hit(limiter).passed).toBe(false);
  });

  test('hết khoảng thời gian thì được thử lại', () => {
    jest.useFakeTimers();
    const limiter = rateLimit({ name: 'u4', windowMs: 60000, max: 1 });
    hit(limiter);
    expect(hit(limiter).passed).toBe(false);
    jest.advanceTimersByTime(60001);
    expect(hit(limiter).passed).toBe(true);
  });

  test('hai giới hạn khác tên không dùng chung bộ đếm', () => {
    const a = rateLimit({ name: 'u5a', windowMs: 60000, max: 1 });
    const b = rateLimit({ name: 'u5b', windowMs: 60000, max: 1 });
    hit(a);
    expect(hit(b).passed).toBe(true);
  });
});
