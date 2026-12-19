// Trình duyệt tự kiểm tra ô bắt buộc, email, đường dẫn... và báo theo ngôn ngữ của trình duyệt
// (máy dùng Chrome tiếng Anh sẽ thấy "Please fill out this field"). Đổi các thông báo đó sang tiếng Việt cho mọi form.
const messageFor = (el) => {
  const v = el.validity;
  if (v.valueMissing) {
    if (el.tagName === 'SELECT' || el.type === 'radio') return 'Vui lòng chọn một mục';
    if (el.type === 'checkbox') return 'Vui lòng đánh dấu ô này';
    if (el.type === 'file') return 'Vui lòng chọn tệp';
    return 'Vui lòng điền vào ô này';
  }
  if (v.typeMismatch) return el.type === 'url' ? 'Đường dẫn cần bắt đầu bằng http:// hoặc https://' : 'Email không đúng định dạng';
  if (v.tooShort) return `Cần nhập ít nhất ${el.minLength} ký tự`;
  if (v.tooLong) return `Chỉ được nhập tối đa ${el.maxLength} ký tự`;
  if (v.rangeUnderflow) return `Giá trị nhỏ nhất là ${el.min}`;
  if (v.rangeOverflow) return `Giá trị lớn nhất là ${el.max}`;
  if (v.patternMismatch) return el.title || 'Nội dung không đúng định dạng';
  return 'Giá trị không hợp lệ';
};

export const setupVietnameseFormMessages = () => {
  const translated = new Set();
  const clear = (el) => { if (translated.delete(el)) el.setCustomValidity(''); };

  document.addEventListener('invalid', (e) => {
    const el = e.target;
    if (!translated.has(el) && el.validity.customError) return; // trang đã tự đặt thông báo riêng
    clear(el);
    translated.add(el);
    el.setCustomValidity(messageFor(el));
  }, true);

  // Thông báo đã đặt làm ô bị coi là sai mãi, nên phải gỡ khi người dùng sửa ô hoặc bấm gửi lại
  document.addEventListener('input', (e) => clear(e.target), true);
  document.addEventListener('change', (e) => clear(e.target), true);
  document.addEventListener('click', (e) => {
    const button = e.target.closest?.('button, input[type="submit"]');
    if (button?.form) Array.from(button.form.elements).forEach(clear);
  }, true);
};
