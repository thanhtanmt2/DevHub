// Trạng thái hướng dẫn lần đầu, nhớ theo từng tài khoản trên trình duyệt:
//   chưa có = chưa xem, 'done' = đã đóng hoặc xem hết, số = đang ở bước đó.
// Trình duyệt chặn lưu trữ thì chỉ là hướng dẫn hiện lại ở lần tải trang sau.
const key = (userId) => `devhub_guide:${userId}`;
const skipKey = (userId) => `devhub_guide_skip:${userId}`; // lưu riêng để mở xem từ menu rồi đóng không làm mất lựa chọn này

export const loadGuide = (userId) => { try { return localStorage.getItem(key(userId)); } catch { return null; } };
export const saveGuide = (userId, value) => { try { localStorage.setItem(key(userId), String(value)); } catch { /* bỏ qua */ } };

// Người dùng chọn "Bỏ qua, không hiện lại": không tự mở nữa, vẫn xem được từ menu tài khoản
export const isGuideSkipped = (userId) => { try { return !!localStorage.getItem(skipKey(userId)); } catch { return false; } };
export const skipGuide = (userId) => { try { localStorage.setItem(skipKey(userId), '1'); } catch { /* bỏ qua */ } };

// Gọi khi đăng nhập: người đã đóng hướng dẫn nhưng tài khoản vẫn còn trống thì được nhắc lại ở lần đăng nhập này.
// Đang làm dở một bước thì giữ nguyên để làm tiếp.
export const remindGuide = (userId) => {
  if (loadGuide(userId) !== 'done') return;
  try { localStorage.removeItem(key(userId)); } catch { /* bỏ qua */ }
};
