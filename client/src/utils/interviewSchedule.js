// Gom và sắp xếp lịch phỏng vấn để người xem tìm nhanh: ca hôm nay và sắp tới lên đầu, ca đã qua xuống cuối

const DAY_MS = 86400000;

// Ca còn chờ người phỏng vấn chấm: chưa có kết luận và Admin cũng chưa nhận / loại hồ sơ
export const awaitingScore = (app) =>
  !app.interview_result && !['ACCEPTED', 'REJECTED'].includes(app.status);

// Bỏ dấu tiếng Việt để tìm "hanh" vẫn ra "Hạnh"
const plain = (s) =>
  (s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

// Tìm theo tên / email ứng viên, vị trí, dự án và tên người phỏng vấn
export const matchInterviewSearch = (app, query) => {
  const q = plain(query).trim();
  if (!q) return true;
  const fields = [
    app.CandidateProfile?.User?.full_name,
    app.CandidateProfile?.User?.email,
    app.ProjectJob?.title,
    app.ProjectJob?.Project?.name,
    app.Interviewer?.name || app.interviewer_name,
  ];
  return fields.some((f) => plain(f).includes(q));
};

const timeOf = (app) => new Date(app.interview_time).getTime();

// Chia thành các nhóm theo thứ tự hiển thị; nhóm rỗng bị bỏ
export function groupInterviews(items, now = Date.now()) {
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const startMs = todayStart.getTime();
  const tomorrowMs = startMs + DAY_MS;

  const today = [];
  const needTime = [];
  const upcoming = [];
  const past = [];
  for (const app of items) {
    if (!app.interview_time) {
      // Chưa có giờ: chỉ ca đang chờ phỏng vấn mới có nghĩa (ứng viên đang tự chọn giờ)
      if (app.status === 'INTERVIEW') needTime.push(app);
      continue;
    }
    const t = timeOf(app);
    if (t >= startMs && t < tomorrowMs) today.push(app);
    else if (t >= tomorrowMs) upcoming.push(app);
    else past.push(app);
  }
  today.sort((a, b) => timeOf(a) - timeOf(b));
  upcoming.sort((a, b) => timeOf(a) - timeOf(b));
  past.sort((a, b) => timeOf(b) - timeOf(a));

  return [
    { key: 'TODAY', label: 'Hôm nay', items: today },
    { key: 'NEED_TIME', label: 'Chờ ứng viên chọn giờ', items: needTime },
    { key: 'UPCOMING', label: 'Sắp tới', items: upcoming },
    { key: 'PAST', label: 'Đã qua', items: past },
  ].filter((g) => g.items.length > 0);
}
