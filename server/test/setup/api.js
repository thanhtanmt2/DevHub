// Dùng chung cho các bài kiểm thử API: thay hàm gửi thư bằng hàm giả (không thư nào được gửi thật, và đọc lại được nội dung thư)
// rồi đóng kết nối cơ sở dữ liệu sau mỗi tệp.
jest.mock('../../src/utils/sendEmail', () => {
  const sendEmail = jest.fn().mockResolvedValue(undefined);
  sendEmail.isConfigured = () => true;
  return sendEmail;
});

// errorHandler ghi mọi lỗi 4xx ra console; các bài kiểm thử cố tình tạo lỗi nên bỏ bớt cho dễ đọc, lỗi 500 vẫn hiện
const originalError = console.error;
beforeAll(() => {
  console.error = (...args) => { if (!/^\[ERROR\] 4\d\d/.test(String(args[0]))) originalError(...args); };
});

afterAll(async () => {
  console.error = originalError;
  const { flushEmails } = require('../../src/utils/notificationMailer');
  await flushEmails(); // chờ hàng đợi thư chạy hết rồi mới đóng kết nối
  await require('../../src/models').sequelize.close();
});
