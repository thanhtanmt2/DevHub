const { Op } = require('sequelize');
const sendEmail = require('./sendEmail');
const { escapeHtml, safeHref } = require('./escapeHtml');

// Email cho Người phỏng vấn (không có tài khoản DevHub, chỉ có email + link chấm điểm riêng):
// báo khi được xếp lịch / ứng viên chốt giờ / ca bị chuyển cho người khác, và nhắc trước giờ phỏng vấn.
// Gửi nền theo hàng đợi, lỗi gửi chỉ ghi log, không làm hỏng thao tác chính. Tắt bằng EMAIL_DISABLED=true.

const TZ = 'Asia/Ho_Chi_Minh';
const REMINDER_LEAD_MINUTES = 60; // nhắc trước giờ phỏng vấn khoảng 1 tiếng

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normalizeEmail = (s) => String(s || '').trim().toLowerCase();
const isValidEmail = (s) => EMAIL_RE.test(normalizeEmail(s)) && normalizeEmail(s).length <= 255;

const isEnabled = () => process.env.EMAIL_DISABLED !== 'true' && sendEmail.isConfigured();
const clientBase = () => (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');

let queue = Promise.resolve();
const enqueue = (mail) => {
  if (!isEnabled() || !mail.to) return Promise.resolve(false);
  queue = queue
    .then(() => sendEmail(mail))
    .then(() => true)
    .catch((err) => {
      console.error(`[InterviewMailer] Không gửi được email tới người phỏng vấn: ${err.message}`);
      return false;
    });
  return queue;
};
const flushInterviewEmails = () => queue;

const hm = (d) => d.toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
// "09:00 – 09:30, thứ Bảy, 06/12/2026"
const formatSlot = (time, durationMin = 30) => {
  if (!time) return null;
  const start = new Date(time);
  const end = new Date(start.getTime() + durationMin * 60000);
  const date = start.toLocaleDateString('vi-VN', { timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
  return { start: hm(start), text: `${hm(start)} – ${hm(end)}, ${date}` };
};

const RESPONSE_LABEL = {
  PENDING: 'Chưa phản hồi',
  CONFIRMED: 'Đã xác nhận tham gia',
  RESCHEDULE_REQUESTED: 'Xin dời lịch',
};

const buildHtml = ({ name, heading, intro, rows, buttons = [], note }) => `
  <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 20px; border-radius: 12px;">
    <div style="background: linear-gradient(135deg, #2563eb 0%, #4f46e5 100%); padding: 24px; border-radius: 8px 8px 0 0; text-align: center;">
      <h1 style="color: white; margin: 0; font-size: 24px;">DevHub</h1>
      <p style="color: rgba(255,255,255,0.85); margin: 6px 0 0; font-size: 14px;">Cổng phỏng vấn ứng viên dự án</p>
    </div>
    <div style="background: white; padding: 28px; border-radius: 0 0 8px 8px; border: 1px solid #e5e7eb; border-top: none;">
      <h2 style="color: #111827; margin: 0 0 16px; font-size: 18px;">${escapeHtml(heading)}</h2>
      <p style="color: #374151; margin: 0 0 12px;">Xin chào <strong>${escapeHtml(name)}</strong>,</p>
      <p style="color: #374151; margin: 0 0 20px;">${escapeHtml(intro)}</p>
      <table style="width: 100%; border-collapse: collapse; background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 8px;">
        ${rows
          .filter(([, value]) => value)
          .map(([label, value]) => `
          <tr>
            <td style="padding: 8px 14px; color: #6b7280; width: 150px; font-size: 14px; vertical-align: top;">${escapeHtml(label)}</td>
            <td style="padding: 8px 14px; color: #111827; font-weight: 600; font-size: 14px;">${escapeHtml(value)}</td>
          </tr>`)
          .join('')}
      </table>
      ${note ? `<p style="color: #92400e; background: #fffbeb; border: 1px solid #fcd34d; border-radius: 8px; padding: 12px 14px; margin: 16px 0 0; font-size: 14px;">${escapeHtml(note)}</p>` : ''}
      <div style="text-align: center; margin: 28px 0 8px;">
        ${buttons
          .filter((b) => safeHref(b.href))
          .map((b, i) => `
          <a href="${safeHref(b.href)}" target="_blank"
             style="display: inline-block; margin: 4px 6px; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 15px; ${
               i === 0 ? 'background: #2563eb; color: white;' : 'background: #eef2ff; color: #3730a3; border: 1px solid #c7d2fe;'
             }">${escapeHtml(b.label)}</a>`)
          .join('')}
      </div>
      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;">
      <p style="color: #9ca3af; font-size: 12px; margin: 0; text-align: center;">
        DevHub — Nền tảng kết nối ứng viên IT với các dự án thực tế<br>
        Email này được gửi tự động, vui lòng không trả lời.
      </p>
    </div>
  </div>`;

// kind: ASSIGNED_TIME | ASSIGNED_SELF | CANDIDATE_PICKED | REMINDER | REASSIGNED_AWAY | CANCELLED (2 loại cuối: ca không còn của người này)
// application cần kèm ProjectJob.Project và CandidateProfile.User; time: giờ hiển thị (mặc định giờ của ca)
function notifyInterviewer(kind, { interviewer, application, time }) {
  if (!interviewer?.email || !application) return Promise.resolve(false);
  const cand = application.CandidateProfile?.User;
  const candName = cand?.full_name || 'Ứng viên';
  const position = application.ProjectJob?.title || 'Vị trí dự án';
  const project = application.ProjectJob?.Project?.name || 'Dự án';
  const duration = application.interview_duration || 30;
  const slot = formatSlot(time !== undefined ? time : application.interview_time, duration);
  const isWithdrawn = ['REASSIGNED_AWAY', 'CANCELLED'].includes(kind);
  const portalUrl = interviewer.share_token
    ? `${clientBase()}/interviewer-portal/${interviewer.share_token}?app=${application.id}`
    : '';

  const rows = [
    ['Ứng viên', cand?.email ? `${candName} (${cand.email})` : candName],
    ['Vị trí', position],
    ['Dự án', project],
    ['Thời gian', slot
      ? slot.text
      : isWithdrawn ? 'Chưa chốt giờ' : `Ứng viên đang tự chọn giờ trống trên lịch của bạn (${duration} phút)`],
    ['Phòng họp', isWithdrawn ? null : application.meet_url],
    ['Phản hồi ứng viên', ['REMINDER', 'ASSIGNED_TIME'].includes(kind) ? RESPONSE_LABEL[application.interview_response] : null],
    ['Ghi chú', isWithdrawn ? null : application.interview_note],
  ];
  const buttons = isWithdrawn
    ? []
    : [
        { href: portalUrl, label: 'Xem hồ sơ & chấm điểm' },
        { href: application.meet_url, label: 'Vào phòng họp' },
      ];

  const content = {
    ASSIGNED_TIME: {
      subject: `Lịch phỏng vấn ${candName} – ${slot?.text || ''}`,
      heading: 'Bạn được phân công phỏng vấn ứng viên',
      intro: `Ban quản lý dự án đã xếp cho bạn một ca phỏng vấn ứng viên cho vị trí "${position}". Bạn có thể xem trước hồ sơ, CV của ứng viên và chấm điểm sau buổi phỏng vấn qua nút bên dưới.`,
    },
    ASSIGNED_SELF: {
      subject: `Bạn được phân công phỏng vấn ${candName} (ứng viên đang chọn giờ)`,
      heading: 'Bạn được phân công phỏng vấn ứng viên',
      intro: `Ban quản lý dự án đã giao cho bạn phỏng vấn ứng viên cho vị trí "${position}". Ứng viên sẽ tự chọn một khung giờ còn trống trên lịch của bạn; DevHub sẽ gửi email báo lại ngay khi ứng viên chốt giờ.`,
    },
    CANDIDATE_PICKED: {
      subject: `${candName} đã chốt giờ phỏng vấn – ${slot?.text || ''}`,
      heading: 'Ứng viên đã chốt giờ phỏng vấn',
      intro: `Ứng viên ${candName} đã chọn khung giờ phỏng vấn với bạn cho vị trí "${position}".`,
    },
    REASSIGNED_AWAY: {
      subject: `Ca phỏng vấn ${candName} đã được chuyển cho người khác`,
      heading: 'Ca phỏng vấn đã được chuyển cho người khác',
      intro: `Ban quản lý dự án đã chuyển ca phỏng vấn ứng viên ${candName} (vị trí "${position}") cho người phỏng vấn khác. Bạn không cần tham gia ca này nữa.`,
    },
    CANCELLED: {
      subject: `Ca phỏng vấn ${candName} đã huỷ`,
      heading: 'Ca phỏng vấn đã huỷ',
      intro: `Ban quản lý dự án đã huỷ ca phỏng vấn ứng viên ${candName} (vị trí "${position}"). Bạn không cần tham gia ca này nữa.`,
    },
    REMINDER: {
      subject: `Nhắc lịch: phỏng vấn ${candName} lúc ${slot?.start || ''}`,
      heading: 'Sắp đến giờ phỏng vấn',
      intro: `Bạn có buổi phỏng vấn ứng viên ${candName} cho vị trí "${position}" bắt đầu lúc ${slot?.start || ''}. Bạn có thể xem lại hồ sơ, CV trước khi vào phòng họp.`,
    },
  }[kind];
  if (!content) return Promise.resolve(false);

  const note = application.interview_response === 'RESCHEDULE_REQUESTED' && application.candidate_reschedule_note && !isWithdrawn
    ? `Ứng viên đã xin dời lịch: "${application.candidate_reschedule_note}". Ban quản lý dự án sẽ liên hệ nếu đổi giờ.`
    : null;

  return enqueue({
    to: interviewer.email,
    subject: `[DevHub] ${content.subject}`,
    html: buildHtml({ name: interviewer.name, heading: content.heading, intro: content.intro, rows, buttons, note }),
  });
}

// Chạy định kỳ: nhắc người phỏng vấn (email) và ứng viên (thông báo + email) khi còn khoảng 1 tiếng đến giờ phỏng vấn
async function sendInterviewReminders() {
  const { ProjectApplication, Interviewer, ProjectJob, Project, CandidateProfile, User } = require('../models');
  const { createNotification } = require('../controllers/notificationController');
  const now = Date.now();
  const due = await ProjectApplication.findAll({
    where: {
      status: 'INTERVIEW',
      interview_reminder_sent_at: null,
      interview_time: { [Op.gt]: new Date(now), [Op.lte]: new Date(now + REMINDER_LEAD_MINUTES * 60000) },
    },
    include: [
      { model: Interviewer },
      { model: ProjectJob, attributes: ['id', 'title', 'project_id'], include: [{ model: Project, attributes: ['id', 'name'] }] },
      { model: CandidateProfile, attributes: ['id'], include: [{ model: User, attributes: ['id', 'full_name', 'email'] }] },
    ],
  });

  let sent = 0;
  for (const app of due) {
    // Đánh dấu trước khi gửi để hai lượt chạy liền nhau không nhắc trùng
    const [marked] = await ProjectApplication.update(
      { interview_reminder_sent_at: new Date() },
      { where: { id: app.id, interview_reminder_sent_at: null } }
    );
    if (!marked) continue;
    sent++;

    notifyInterviewer('REMINDER', { interviewer: app.Interviewer, application: app });

    const candidate = app.CandidateProfile?.User;
    if (candidate) {
      const slot = formatSlot(app.interview_time, app.interview_duration || 30);
      await createNotification({
        user_id: candidate.id,
        type: 'APPLICATION',
        title: `Nhắc lịch phỏng vấn lúc ${slot.start}`,
        message: `Buổi phỏng vấn vị trí "${app.ProjectJob?.title || 'dự án'}" (${app.ProjectJob?.Project?.name || 'DevHub'}) với ${app.Interviewer?.name || app.interviewer_name || 'Ban quản lý dự án'} diễn ra lúc ${slot.text}.${app.meet_url ? ` Link phòng họp: ${app.meet_url}` : ''}`,
        link: '/candidate/applications',
      });
    }
  }
  return sent;
}

module.exports = {
  notifyInterviewer,
  sendInterviewReminders,
  flushInterviewEmails,
  isValidEmail,
  normalizeEmail,
  REMINDER_LEAD_MINUTES,
};
