const errorHandler = require('../../src/middleware/errorHandler');
const AppError = require('../../src/utils/AppError');

function handle(err) {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  errorHandler(err, {}, res, () => {});
  return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0] };
}
const named = (name, extra = {}) => Object.assign(new Error('chi tiết kỹ thuật'), { name, ...extra });

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

describe('errorHandler', () => {
  test('lỗi nghiệp vụ giữ nguyên mã, thông báo và code', () => {
    const { status, body } = handle(new AppError('Không tìm thấy dự án', 404, 'NOT_FOUND'));
    expect(status).toBe(404);
    expect(body).toEqual({ success: false, message: 'Không tìm thấy dự án', code: 'NOT_FOUND' });
  });

  test.each([
    ['trùng dữ liệu', named('SequelizeUniqueConstraintError'), 409],
    ['sai ràng buộc dữ liệu', named('SequelizeValidationError'), 400],
    ['dữ liệu đang được dùng nơi khác', named('SequelizeForeignKeyConstraintError'), 409],
    ['file quá lớn', named('MulterError', { code: 'LIMIT_FILE_SIZE' }), 400],
    ['UUID sai định dạng', named('SequelizeDatabaseError', { parent: { code: '22P02' } }), 404],
    ['JSON hỏng', named('SyntaxError', { type: 'entity.parse.failed' }), 400],
    ['body quá lớn', named('PayloadTooLargeError', { type: 'entity.too.large' }), 413],
  ])('%s → %s', (_name, err, expected) => {
    expect(handle(err).status).toBe(expected);
  });

  test('lỗi hệ thống trả 500 và không để lộ nội dung kỹ thuật', () => {
    const { status, body } = handle(new Error('relation "users" does not exist'));
    expect(status).toBe(500);
    expect(body.message).not.toContain('users');
    expect(body.stack).toBeUndefined();
  });
});
