# DevHub – Nền Tảng Kết Nối Việc Làm & Nhân Sự IT

> **Đề tài Tiểu luận chuyên ngành – Công nghệ Phần mềm**
> Trường Đại học Công nghệ Kỹ thuật TP.HCM – Khoa CNTT

**Trang chạy thật:** https://devhubvn.up.railway.app

## Tổng quan

DevHub là nền tảng Hybrid Web Platform tích hợp:
1. **Sàn giao dịch việc làm IT** (Freelance / Remote / Part-time)
2. **Phân hệ quản lý dự án nội bộ** với Workspace Kanban

**Nhóm thực hiện:**
- Đào Minh Nhựt – 23110282
- Lê Thanh Tân – 23110316

**GVHD:** PGS.TS Hoàng Văn Dũng

---

## Tech Stack

| Phần | Công nghệ |
|------|-----------|
| Giao diện | React 18 + Vite + Tailwind CSS |
| Máy chủ | Node.js + Express.js |
| Cơ sở dữ liệu | PostgreSQL + Sequelize ORM |
| Đăng nhập | JWT (Access + Refresh Token), Google, phân quyền theo vai trò |
| Email | Brevo (trang chạy thật), SMTP (chạy ở máy) |
| AI | Mô hình Logistic Regression + TF-IDF gợi ý việc làm (`ml/`), Google Gemini đọc CV và mô tả công việc |
| Kiểm thử, triển khai | Jest, Supertest, ESLint, GitHub Actions, Railway |

---

## Cài đặt và chạy ở máy

### Yêu cầu

- Node.js 20 trở lên (nhóm dùng bản 22)
- PostgreSQL (nhóm dùng bản 18). Lệnh nạp dữ liệu cần `psql`: có trong `PATH`, hoặc PostgreSQL cài ở thư mục mặc định trên Windows.

### 1. Tải mã nguồn và cài thư viện

```bash
git clone https://github.com/thanhtanmt2/DevHub.git
cd DevHub

cd server
npm install

cd ../client
npm install
```

### 2. Cấu hình môi trường

Chép `server/.env.example` thành `server/.env` và `client/.env.example` thành `client/.env`.

Trong `server/.env`, sửa các dòng sau, những dòng khác giữ nguyên:

| Biến | Giá trị |
|------|---------|
| `DB_USER`, `DB_PASSWORD` | Tài khoản PostgreSQL ở máy bạn |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | Hai chuỗi ngẫu nhiên khác nhau |
| `EMAIL_DISABLED` | `true`, để dữ liệu mẫu không gửi thư thật |

Các phần sau không bắt buộc, bỏ trống thì web vẫn chạy:

| Chức năng | Biến cần điền |
|-----------|---------------|
| Gửi email | Đặt `EMAIL_DISABLED=false`, rồi điền `BREVO_API_KEY` và `EMAIL_FROM`, hoặc bốn biến `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS` nếu dùng SMTP |
| AI đọc CV và mô tả công việc | `GEMINI_API_KEY` |
| Đăng nhập bằng Google | `GOOGLE_CLIENT_ID` trong `server/.env` và `VITE_GOOGLE_CLIENT_ID` trong `client/.env`, cùng một giá trị |

> Không đưa tệp `.env` lên Git.

### 3. Tạo cơ sở dữ liệu và nạp dữ liệu mẫu

Tạo cơ sở dữ liệu trống tên `devhub_db` bằng pgAdmin, hoặc chạy câu SQL:

```sql
CREATE DATABASE devhub_db;
```

Sau đó nạp bảng và dữ liệu mẫu từ `server/database_dump.sql`:

```bash
cd server
npm run db:import
```

> Lệnh này **xóa và tạo lại toàn bộ bảng** trong cơ sở dữ liệu ghi ở `server/.env`. Chỉ chạy khi cài mới hoặc muốn đưa dữ liệu về ban đầu.

Trước buổi demo, chạy thêm `npm run db:prepare-demo` để làm mới mốc thời gian (tin còn hạn nộp, lịch phỏng vấn sắp tới, task đang làm) và dữ liệu của ba tài khoản demo `admin@devhub.vn`, `employer@fpt.com`, `dev1@gmail.com`. Lệnh chạy lại được nhiều lần.

### 4. Đặt mật khẩu để đăng nhập

Dữ liệu mẫu có sẵn tài khoản cho cả ba vai trò:

| Vai trò | Email |
|---------|-------|
| Quản trị viên | `admin@devhub.vn` |
| Ứng viên | `dev1@gmail.com` |
| Nhà tuyển dụng | `employer@fpt.com` |

Đặt mật khẩu cho tài khoản muốn dùng trên cơ sở dữ liệu ở máy bạn (thay email và mật khẩu ở cuối lệnh):

```bash
cd server
node -e "require('dotenv').config();const {User}=require('./src/models');require('bcryptjs').hash(process.argv[2],12).then(h=>User.update({password_hash:h},{where:{email:process.argv[1]}})).then(([n])=>{console.log(n?'Da dat mat khau':'Khong tim thay email');process.exit()})" admin@devhub.vn MatKhauCuaBan
```

### 5. Chạy

```bash
# Cửa sổ 1: máy chủ, cổng 5000
cd server
npm run dev

# Cửa sổ 2: giao diện, cổng 5173
cd client
npm run dev
```

Mở trình duyệt tại http://localhost:5173

---

## Lần đầu sử dụng

Đăng ký ở góc trên bên phải, chọn vai trò, rồi bấm liên kết xác thực trong email. Chạy ở máy với `EMAIL_DISABLED=true` thì không có email này, hãy dùng ba tài khoản mẫu ở mục 4.

Tài khoản mới đăng nhập sẽ thấy hướng dẫn từng bước ngay trên web. Xem lại ở menu tài khoản, mục **Hướng dẫn sử dụng**.

**Ứng viên**
1. Vào **Hồ sơ năng lực**, thêm kỹ năng và kinh nghiệm, hoặc bấm **Nhập từ CV** để AI điền giúp.
2. Xem việc làm được gợi ý ở **Tổng quan**, hoặc tìm trong **Việc làm** và **Dự án thời vụ**, rồi bấm **Ứng tuyển**.
3. Theo dõi kết quả và chọn giờ phỏng vấn ở **Hồ sơ ứng tuyển**.
4. Được nhận vào dự án thì mở **Dự án của tôi** để làm và nộp công việc.

**Nhà tuyển dụng**
1. Điền **Hồ sơ doanh nghiệp** và chờ quản trị viên xác thực.
2. Vào **Tin tuyển dụng & hồ sơ**, bấm **+ Đăng tin mới**. Tin hiển thị sau khi được duyệt.
3. Mở từng tin để xem hồ sơ ứng tuyển, hoặc chủ động tìm người ở **Tìm ứng viên**.

**Quản trị viên**
1. Duyệt doanh nghiệp ở **Xác thực doanh nghiệp** và duyệt tin ở **Duyệt tin tuyển dụng**.
2. Vào **Dự án nội bộ**, bấm **+ Tạo dự án mới** (Workspace được tạo kèm) rồi thêm vị trí cần tuyển.
3. Đặt lịch phỏng vấn cho người ứng tuyển, chọn **Duyệt vào Workspace** khi đạt, rồi giao việc trong Workspace.
4. Xong việc thì đóng dự án, chấm điểm từng thành viên và ghi nhận ở **Thanh toán**.

---

## Kiểm thử và triển khai

| Lệnh | Chạy ở | Việc |
|------|--------|------|
| `npm test` | `server` | Chạy toàn bộ kiểm thử, dùng cơ sở dữ liệu riêng `devhub_test` |
| `npm run lint` | `server`, `client` | Kiểm tra quy ước viết mã |
| `npm run build` | `client` | Build giao diện |

Khi đẩy mã lên nhánh `main`, GitHub Actions chạy Build, Lint, Test và quét lộ khóa. Tất cả đạt thì mã được chuyển sang nhánh `production` và Railway tự triển khai. Không đẩy thẳng lên `production`.

Quy ước viết mã và làm việc nhóm: [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Cấu trúc dự án

```
DevHub/
├── client/                  # Giao diện React
│   └── src/
│       ├── api/             # Gọi API
│       ├── components/      # Thành phần dùng chung
│       ├── contexts/        # Trạng thái đăng nhập
│       ├── hooks/           # Hook dùng chung
│       ├── layouts/         # Khung trang
│       ├── pages/           # Các trang theo vai trò
│       └── utils/           # Hàm hỗ trợ
├── server/                  # Máy chủ Express
│   ├── src/
│   │   ├── config/          # Cấu hình cơ sở dữ liệu
│   │   ├── controllers/     # Xử lý nghiệp vụ
│   │   ├── middleware/      # Xác thực, phân quyền, kiểm tra dữ liệu
│   │   ├── models/          # Bảng dữ liệu, mỗi bảng một tệp
│   │   ├── routes/          # Đường dẫn API
│   │   └── utils/           # Email, AI, tác vụ định kỳ
│   ├── scripts/             # Nạp, xuất và tạo dữ liệu mẫu
│   ├── test/                # Kiểm thử unit và API
│   └── database_dump.sql    # Cấu trúc bảng và dữ liệu mẫu
├── ml/                      # Huấn luyện và trọng số mô hình gợi ý việc làm
├── .github/workflows/       # Pipeline CI/CD
├── CONTRIBUTING.md          # Quy ước viết mã
└── DeCuongTieuLuan.md       # Đề cương gốc
```

---

## API Endpoints

### Auth
| Method | Endpoint | Mô tả |
|--------|----------|-------|
| POST | `/api/auth/register` | Đăng ký tài khoản |
| GET | `/api/auth/verify-email/:token` | Xác thực email |
| POST | `/api/auth/login` | Đăng nhập |
| POST | `/api/auth/login/2fa` | Nhập mã xác minh hai bước |
| POST | `/api/auth/google` | Đăng nhập bằng Google |
| POST | `/api/auth/refresh` | Làm mới access token |
| POST | `/api/auth/logout` | Đăng xuất |
| POST | `/api/auth/forgot-password` | Quên mật khẩu |
| POST | `/api/auth/reset-password/:token` | Đặt lại mật khẩu |
| GET | `/api/auth/me` | Thông tin user hiện tại |

### Các nhóm khác
| Đường dẫn | Nội dung |
|-----------|----------|
| `/api/home` | Trang chủ, việc làm và dự án gợi ý |
| `/api/jobs`, `/api/project-jobs` | Tin tuyển dụng, vị trí dự án thời vụ |
| `/api/applications` | Ứng tuyển |
| `/api/candidates` | Hồ sơ, CV, kỹ năng của ứng viên |
| `/api/employer` | Chức năng của nhà tuyển dụng |
| `/api/workspaces`, `/api/tasks` | Workspace Kanban, công việc |
| `/api/forum` | Diễn đàn, tin nhắn |
| `/api/notifications` | Thông báo |
| `/api/admin` | Chức năng của quản trị viên |
| `/api/skills`, `/api/upload` | Danh mục kỹ năng, tải tệp lên |

Khai báo chi tiết nằm trong `server/src/routes/`.

---

## Roles & Permissions

| Role | Phạm vi |
|------|---------|
| `ADMIN` | Toàn bộ hệ thống + Workspace nội bộ |
| `CANDIDATE` | Hồ sơ, ứng tuyển, tham gia Workspace |
| `EMPLOYER` | Đăng tin, tìm ứng viên (không có Workspace) |
