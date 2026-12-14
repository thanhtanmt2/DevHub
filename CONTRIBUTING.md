# Quy ước viết mã của nhóm DevHub

Tài liệu này áp dụng cho mọi thay đổi trong repository. Những quy ước có dấu **[ESLint]** được kiểm tra tự động: vi phạm thì `npm run lint` báo lỗi và pipeline dừng, không triển khai.

## 1. Lệnh cần nhớ

Chạy trong thư mục `server` hoặc `client`:

| Lệnh | Ở đâu | Việc |
|---|---|---|
| `npm run lint` | server, client | Kiểm tra quy ước viết mã. Phải có 0 lỗi |
| `npm test` | server | Chạy toàn bộ kiểm thử (unit và API) |
| `npm run test:unit` | server | Chỉ chạy unit, không cần cơ sở dữ liệu |
| `npm run test:coverage` | server | Chạy kiểm thử và đo độ phủ. Dưới 50% dòng phần lõi là hỏng |
| `npm run measure:api` | server | Đo thời gian phản hồi của 4 API chính |
| `npm run build` | client | Build giao diện |

Trước khi đẩy mã: chạy `lint` ở phần vừa sửa, và chạy `npm test` nếu có sửa máy chủ.

## 2. Quy ước chung

| Quy ước | Kiểm tra |
|---|---|
| Không dùng `var`; biến không gán lại thì dùng `const` | [ESLint] `no-var`, `prefer-const` |
| So sánh bằng `===` và `!==`. Riêng `== null` được phép, để bắt cả `null` lẫn `undefined` | [ESLint] `eqeqeq` |
| Không để lại biến, hàm, import không dùng | [ESLint] `no-unused-vars` |
| Tệp lưu UTF-8 không BOM | [ESLint] `unicode-bom` |
| Toàn bộ bộ quy tắc khuyến nghị của ESLint | [ESLint] `js/recommended` |
| Thụt lề 2 dấu cách, chuỗi dùng nháy đơn, có dấu chấm phẩy cuối câu lệnh | Xem khi review |
| Tên biến, hàm, tệp bằng tiếng Anh. Chú thích và câu hiển thị cho người dùng bằng tiếng Việt | Xem khi review |
| Chú thích ghi **lý do** hoặc quy tắc nghiệp vụ, không kể lại câu lệnh | Xem khi review |

## 3. Máy chủ (`server/`)

Node.js, Express, Sequelize, CommonJS.

```
src/app.js          ứng dụng Express (kiểm thử nạp tệp này)
index.js            khởi động: kết nối cơ sở dữ liệu, mở cổng, tác vụ định kỳ
src/routes/         khai báo đường dẫn, quyền truy cập, kiểm tra dữ liệu đầu vào
src/controllers/    xử lý nghiệp vụ, mỗi nhóm chức năng một tệp
src/middleware/     xác thực, giới hạn số lần thử, tải tệp, xử lý lỗi
src/models/         bảng dữ liệu, mỗi bảng một tệp
src/utils/          hàm dùng chung
test/               kiểm thử
```

- **Đặt tên:** tệp controller là `tenNhomController.js`; model viết hoa chữ đầu và ở số ít (`ProjectJob.js`); tên bảng và cột dùng `snake_case` (`project_jobs`, `created_at`).
- **Trả lời API** luôn có dạng `{ success, data, message }`.
- **Báo lỗi:** ném `new AppError('Câu tiếng Việt cho người dùng', mã)` và chuyển bằng `next(error)`. Không tự trả mã 500 trong controller; `errorHandler` lo việc đó.
- **Quyền truy cập** kiểm tra ở máy chủ, không dựa vào việc giao diện ẩn nút. Vai trò chung dùng `authorize(...)` ở route; quyền trong Workspace dùng `src/utils/workspaceAccess.js`.
- **Nội dung người dùng nhập** đưa vào email phải qua `escapeHtml`.
- **Biểu thức chính quy** không lồng hai phép lặp, ví dụ `([a-z]*)*`: chuỗi dài có thể làm treo máy chủ.
- **Khóa, mật khẩu** chỉ nằm trong `.env` (không đưa vào git) hoặc biến môi trường trên Railway. Pipeline quét lộ khóa bằng gitleaks.

## 4. Giao diện (`client/`)

React 18, Vite, Tailwind CSS, ES Modules.

- **Đặt tên:** component và trang viết `PascalCase.jsx`; hàm dùng chung viết `camelCase.js`.
- **Gọi API** qua các tệp trong `src/api/`, không gọi thẳng địa chỉ trong component.
- **Hook** chỉ gọi ở cấp cao nhất của component: [ESLint] `react-hooks/rules-of-hooks`. Danh sách phụ thuộc của `useEffect` thiếu thì cảnh báo: `react-hooks/exhaustive-deps`.
- **Hộp thoại xác nhận** dùng `useConfirm()` trong `components/common/ConfirmDialog.jsx`, không dùng `window.confirm()`.
- **Màu và nhãn trạng thái** lấy từ `src/utils/` (`applicationStatus.js`, `colors.js`, `jobMeta.js`), không viết lại ở từng trang.

## 5. Kiểm thử

- `test/unit/`: hàm nghiệp vụ, không dùng cơ sở dữ liệu. `test/api/`: gọi API thật bằng Supertest.
- Kiểm thử API dùng **cơ sở dữ liệu riêng** `devhub_test`, tự tạo và làm mới mỗi lần chạy. Tên không kết thúc bằng `_test` thì dừng ngay, để không chạm vào dữ liệu thật.
- Mặc định lấy tài khoản PostgreSQL trong `server/.env`; muốn dùng tài khoản khác thì đặt `TEST_DB_HOST`, `TEST_DB_USER`, `TEST_DB_PASSWORD`.
- Không email nào được gửi và không dịch vụ ngoài nào được gọi khi chạy kiểm thử.
- Tên bài kiểm thử là một câu tiếng Việt nói rõ quy tắc, ví dụ *"người được giao không tự duyệt task của mình"*.
- Sửa một lỗi thì thêm bài kiểm thử tái hiện lỗi đó. Quy tắc nghiệp vụ mới phải có cả ca đúng và ca bị từ chối.

## 6. Git

- **Nhánh:** làm việc trên nhánh `tuanNN`, gộp vào `main` khi đã kiểm tra xong.
- **Commit:** `loại: mô tả ngắn bằng tiếng Việt`.

| Loại | Dùng khi |
|---|---|
| `feat` | thêm chức năng |
| `fix` | sửa lỗi |
| `refactor` | viết lại mã, không đổi chức năng |
| `test` | thêm hoặc sửa kiểm thử |
| `docs` | tài liệu |
| `chore` | cấu hình, thư viện, dọn dẹp |

- **Không đưa vào git:** `.env`, tệp người dùng tải lên khi chạy thử, báo cáo sinh tự động (`coverage/`, `reports/`).

## 7. Pipeline

Cấu hình ở `.github/workflows/ci.yml`, xem kết quả ở tab **Actions** trên GitHub.

1. **Build:** đúng lệnh Railway dùng.
2. **Lint:** ESLint cả hai phần, 0 lỗi.
3. **Test:** toàn bộ kiểm thử trên PostgreSQL tạm, độ phủ phần lõi từ 50%.
4. **Triển khai:** chỉ trên `main` và chỉ khi các bước trên cùng bước quét gitleaks đều đạt. Mã được chuyển sang nhánh `production`, Railway chạy bản mới, pipeline chờ trang thật báo đúng commit.

Nhánh `production` do pipeline cập nhật, không đẩy mã trực tiếp lên đó.

Báo cáo ESLint, độ phủ và gitleaks của mỗi lần chạy tải được ở cuối trang lần chạy (mục **Artifacts**).

Khi gitleaks báo một khóa bị lộ: **đổi khóa đó trước**, rồi mới xóa khỏi mã. Chỉ thêm vào `.gitleaksignore` khi chắc chắn giá trị đã hết tác dụng, và ghi rõ lý do.
