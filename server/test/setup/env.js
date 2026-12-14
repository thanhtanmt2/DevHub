// Biến môi trường cho mọi bài kiểm thử. Chạy trước khi nạp bất kỳ mã nào của máy chủ.
// Đặt chuỗi rỗng thay vì xóa biến: src/config/database.js gọi lại dotenv nên biến bị xóa sẽ được nạp lại từ .env.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });

Object.assign(process.env, {
  NODE_ENV: 'test',
  TZ: 'Asia/Ho_Chi_Minh',

  // Cơ sở dữ liệu riêng, KHÔNG BAO GIỜ dùng devhub_db hay cơ sở dữ liệu trên Railway
  DATABASE_URL: '',
  DB_SSL: '',
  DB_HOST: process.env.TEST_DB_HOST || 'localhost',
  DB_PORT: process.env.TEST_DB_PORT || process.env.DB_PORT || '5432',
  DB_NAME: process.env.TEST_DB_NAME || 'devhub_test',
  DB_USER: process.env.TEST_DB_USER || process.env.DB_USER || 'postgres',
  DB_PASSWORD: process.env.TEST_DB_PASSWORD || process.env.DB_PASSWORD || '',

  // Khóa giả, chỉ dùng khi kiểm thử
  JWT_SECRET: 'test-access',
  JWT_REFRESH_SECRET: 'test-refresh',
  JWT_EXPIRE: '15m',
  JWT_REFRESH_EXPIRE: '7d',

  // Chặn mọi thư thật và mọi lời gọi ra dịch vụ ngoài
  EMAIL_DISABLED: 'true',
  EMAIL_HOST: '127.0.0.1',
  EMAIL_PORT: '9',
  EMAIL_USER: '',
  EMAIL_PASS: '',
  BREVO_API_KEY: '',
  GEMINI_API_KEY: '',
  GOOGLE_CLIENT_ID: '',
  CLIENT_URL: 'http://localhost:5173',
});

if (!/_test$/.test(process.env.DB_NAME)) {
  throw new Error(`Tên cơ sở dữ liệu kiểm thử phải kết thúc bằng "_test" (đang là "${process.env.DB_NAME}")`);
}
