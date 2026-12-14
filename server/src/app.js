// Ứng dụng Express (middleware + route), không mở cổng và không chạy tác vụ nền.
// index.js dùng để chạy thật; bài kiểm thử API (test/api) nạp thẳng tệp này qua Supertest.
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const errorHandler = require('./middleware/errorHandler');
const { mountClient } = require('./utils/serveClient');

const app = express();

// Chạy sau proxy của Railway: lấy đúng địa chỉ IP và giao thức (https) của người dùng
app.set('trust proxy', 1);

// Middleware
// Khi máy chủ phục vụ luôn giao diện thì cần cho phép những nguồn mà giao diện dùng: đăng nhập Google, Google Fonts, ảnh https
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'script-src': ["'self'", 'https://accounts.google.com'],
      'frame-src': ["'self'", 'https://accounts.google.com'],
      'connect-src': ["'self'", 'https://accounts.google.com'],
      'img-src': ["'self'", 'data:', 'blob:', 'https:'],
      'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://accounts.google.com'],
      'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
      'upgrade-insecure-requests': null, // đã chạy sau HTTPS của Railway; bỏ để thử bản production qua http://localhost
    },
  },
  // Cửa sổ đăng nhập Google cần postMessage về trang gốc
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
}));
app.use(cors({
  origin: process.env.CLIENT_URL || 'http://localhost:5173',
  credentials: true,
}));
app.use(morgan('dev', {
  skip: (req) => process.env.NODE_ENV === 'test' || req.url.includes('/api/notifications')
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Chuẩn hoá tham số phân trang: page/limit không phải số hoặc nhỏ hơn 1 thì bỏ đi để dùng giá trị mặc định
// (trước đây ?limit=abc làm câu SQL lỗi 500); limit tối đa 100
app.use('/api', (req, res, next) => {
  for (const key of ['page', 'limit']) {
    if (req.query[key] === undefined) continue;
    const n = parseInt(req.query[key], 10);
    if (!Number.isFinite(n) || n < 1) delete req.query[key];
    else req.query[key] = String(key === 'limit' ? Math.min(n, 100) : n);
  }
  next();
});

// Health check
// commit: Railway tự đặt biến này; pipeline dùng nó để biết bản mới đã chạy thật chưa (.github/workflows/ci.yml)
app.get('/api/health', (req, res) => {
  res.json({ success: true, message: 'DevHub API is running', commit: process.env.RAILWAY_GIT_COMMIT_SHA || null, timestamp: new Date().toISOString() });
});

app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/upload', require('./routes/upload'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/candidates', require('./routes/candidates'));
app.use('/api/employer', require('./routes/employer'));
app.use('/api/jobs', require('./routes/jobs'));
app.use('/api/project-jobs', require('./routes/projectJobs'));
app.use('/api/applications', require('./routes/applications'));
app.use('/api/workspaces', require('./routes/workspaces'));
app.use('/api/tasks', require('./routes/tasks'));
app.use('/api/skills', require('./routes/skills'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/home', require('./routes/home'));
app.use('/api/forum', require('./routes/forum'));

// Giao diện (client/dist) khi deploy: phải gắn sau các route API và trước bộ xử lý 404
mountClient(app);

// 404
app.use((req, res) => {
  res.status(404).json({ success: false, message: 'Không tìm thấy đường dẫn' });
});

// Error handler
app.use(errorHandler);

module.exports = app;
