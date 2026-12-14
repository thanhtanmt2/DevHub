require('dotenv').config();
// Giờ trong email / thông báo do máy chủ định dạng: máy chủ Railway mặc định chạy giờ UTC (lệch 7 tiếng) nên đặt giờ Việt Nam
process.env.TZ = process.env.TZ || 'Asia/Ho_Chi_Minh';
const app = require('./src/app');
const { sequelize } = require('./src/models');
const { startCronJobs, cleanupOrphanFiles } = require('./src/utils/cronJobs');
const { seedUploads } = require('./src/utils/seedUploads');

const PORT = process.env.PORT || 5000;

// Start
const startServer = async () => {
  try {
    if (process.env.NODE_ENV === 'development') {
      sequelize.options.logging = (msg) => {
        require('fs').appendFileSync(require('path').join(__dirname, 'sql_logs.txt'), msg + '\n');
      };
    }
    // In địa chỉ cơ sở dữ liệu đang dùng (không in mật khẩu) để dễ phát hiện khi deploy thiếu biến môi trường
    const { host, port, database } = sequelize.config;
    console.log(`🗄️  Đang kết nối cơ sở dữ liệu ${host}:${port}/${database}`);
    if (process.env.NODE_ENV === 'production' && ['localhost', '127.0.0.1', '::1'].includes(host)) {
      console.warn('⚠ Đang ở chế độ production nhưng cơ sở dữ liệu trỏ về localhost: kiểm tra biến DB_HOST / DATABASE_URL của dịch vụ');
    }
    await sequelize.authenticate();
    const schemaPatches = [
      `CREATE TABLE IF NOT EXISTS interviewers (
        id UUID PRIMARY KEY,
        name VARCHAR(150) NOT NULL,
        title VARCHAR(150),
        default_meet_url VARCHAR(500),
        share_token VARCHAR(100) UNIQUE,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      );`,
      `ALTER TABLE interviewers ADD COLUMN IF NOT EXISTS share_token VARCHAR(100);`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_interviewers_share_token ON interviewers (share_token);`,
      `ALTER TABLE project_applications
        ADD COLUMN IF NOT EXISTS interviewer_id UUID,
        ADD COLUMN IF NOT EXISTS interview_duration INTEGER DEFAULT 30,
        ADD COLUMN IF NOT EXISTS interviewer_name VARCHAR(150),
        ADD COLUMN IF NOT EXISTS interview_response VARCHAR(30) DEFAULT 'PENDING',
        ADD COLUMN IF NOT EXISTS candidate_reschedule_note TEXT,
        ADD COLUMN IF NOT EXISTS interview_responded_at TIMESTAMP WITH TIME ZONE,
        ADD COLUMN IF NOT EXISTS interview_result VARCHAR(30),
        ADD COLUMN IF NOT EXISTS interview_score DECIMAL(4,2),
        ADD COLUMN IF NOT EXISTS interview_criteria_scores JSONB,
        ADD COLUMN IF NOT EXISTS interview_feedback TEXT,
        ADD COLUMN IF NOT EXISTS interview_evaluated_at TIMESTAMP WITH TIME ZONE;`,
      `ALTER TABLE payments ADD COLUMN IF NOT EXISTS proof_image_url VARCHAR(500);`,
      `ALTER TABLE interviewers ADD COLUMN IF NOT EXISTS email VARCHAR(255);`,
      `ALTER TABLE interviewers ADD COLUMN IF NOT EXISTS availability JSONB;`,
      `ALTER TABLE project_applications ADD COLUMN IF NOT EXISTS interview_reminder_sent_at TIMESTAMP WITH TIME ZONE;`,
    ];
    for (const sql of schemaPatches) {
      try {
        await sequelize.query(sql);
      } catch (err) {
        console.warn('Schema check warning:', err.message);
      }
    }
    console.log('✅ Database connected');
    if (process.env.NODE_ENV === 'development') {
      console.log('✅ Models synced');
    }
    // Volume uploads trên Railway ban đầu trống: chép ảnh mẫu / logo từ bản chụp lúc build (chỉ file còn thiếu)
    try {
      const copied = seedUploads();
      if (copied) console.log(`📁 Đã chép ${copied} tệp mẫu vào thư mục uploads`);
    } catch (err) {
      console.warn('Không chép được tệp mẫu vào uploads:', err.message);
    }
    app.listen(PORT, () => {
      console.log(`🚀 Server running on http://localhost:${PORT}`);
      // Khởi động hệ thống dọn rác ngầm
      startCronJobs();

      // (Tuỳ chọn) Chạy dọn dẹp ngay lần đầu bật server nếu muốn nghiệm thu
      setTimeout(() => cleanupOrphanFiles(), 5000); 
    });
  } catch (error) {
    console.error('❌ Unable to start server:', error);
    process.exit(1);
  }
};

startServer();
