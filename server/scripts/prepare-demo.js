// Chuẩn bị dữ liệu cho buổi quay video demo và báo cáo. Chạy lại được nhiều lần: mỗi lần chạy, thời gian được tính lại theo ngày chạy.
//   cd server && npm run db:prepare-demo
// Dùng DB trong server/.env. Cần có dữ liệu mẫu (npm run db:seed-demo) và ba tài khoản demo chính:
//   employer@fpt.com (doanh nghiệp FPT Software), admin@devhub.vn (Admin), dev1@gmail.com (ứng viên)
// Script làm:
//  1. Xóa "Dự án thử A", "Dự án thử B" của buổi thử nghiệm người dùng (nếu còn)
//  2. Làm mới thời gian: tin đang tuyển (hạn nộp còn 30–70 ngày), dự án đang tuyển (lịch phỏng vấn sắp tới), dự án đang triển khai
//  3. FPT Software: hồ sơ doanh nghiệp, tin ở các trạng thái, hồ sơ ứng tuyển đủ các trạng thái, ứng viên đã lưu
//  4. dev1: hồ sơ, CV, kỹ năng, kinh nghiệm (nhân vật hư cấu), đơn ứng tuyển (chưa có đơn nào ở bước phỏng vấn), đang làm trong dự án đặt lịch khám
//  5. Thông báo và nhật ký hoạt động mới cho 3 tài khoản
// Không gửi email nào: chỉ ghi thẳng vào DB; lịch phỏng vấn mẫu được đánh dấu "đã nhắc" để máy chủ không gửi thư nhắc lịch.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const { v5: uuidv5 } = require('uuid');
const { sequelize } = require('../src/models');

sequelize.options.logging = false;

// ═════════════════════════════════════════════ Hằng số, tiện ích ═════════════════════════════════════════════
const NS = '6f1c3a52-0d6e-4b61-9d3c-2f4d6a1b8e90'; // cùng không gian ID với seed-demo.js, thêm tiền tố "prep"
const id = (...parts) => uuidv5(['prep', ...parts].join(':'), NS);
// Số "ngẫu nhiên" cố định theo khóa (0..1): chạy lại vẫn ra cùng kết quả
const frac = (...parts) => parseInt(uuidv5(['frac', ...parts].join(':'), NS).slice(0, 8), 16) / 0x100000000;

const MS_HOUR = 3600000;
const MS_DAY = 24 * MS_HOUR;
const NOW = new Date();
const ago = (days) => new Date(NOW.getTime() - days * MS_DAY);
const inDays = (days) => new Date(NOW.getTime() + days * MS_DAY);
// Giờ Việt Nam (UTC+7), không phụ thuộc múi giờ của máy chạy script
const VN = 7 * MS_HOUR;
const vnAt = (d, h, m = 0) => { const x = new Date(d.getTime() + VN); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate(), h, m) - VN); };
const endOfDayVN = (d) => new Date(vnAt(d, 23, 59).getTime() + 59000);
const dateVN = (d) => new Date(d.getTime() + VN).toISOString().slice(0, 10);
// Thứ 7, Chủ nhật → dời sang thứ 2
const weekday = (d) => { const w = new Date(d.getTime() + VN).getUTCDay(); return w === 6 ? new Date(d.getTime() + 2 * MS_DAY) : w === 0 ? new Date(d.getTime() + MS_DAY) : d; };
const money = (n) => `${Number(n).toLocaleString('vi-VN')}đ`;

const ACCOUNTS = { admin: 'admin@devhub.vn', employer: 'employer@fpt.com', dev1: 'dev1@gmail.com' };
const TRIAL_PROJECTS = ['Dự án thử A', 'Dự án thử B'];
const RECRUITING_PROJECT = 'Cổng thông tin tuyển sinh trực tuyến';
const DEV1_SAVED_PROJECT_JOB = 'Fullstack Developer (Cổng tuyển sinh) – Phần hồ sơ';
const WORK_PROJECT = 'Hệ thống đặt lịch khám bệnh trực tuyến';
const DEV1_CV = 'demo-cv-nguyen-van-dev.pdf';
const INTERVIEWER = 'DevHub Admin';
// Ứng viên mẫu dùng làm người ứng tuyển: bỏ tài khoản thử nghiệm người dùng (ND-xx, NTD-xx) và tài khoản thử CV thật
const SAMPLE_CANDIDATE = "u.email LIKE '%@demo.devhub.vn' AND u.email !~ '^n?t?d[0-9]+@' AND u.email NOT LIKE 'khiem%' AND u.status = 'ACTIVE'";
const PREP = { prep: true }; // đánh dấu thông báo / nhật ký do script tạo, để chạy lại thì xóa đi tạo lại

const COVER_LETTERS = [
  'Em đã đọc kỹ mô tả công việc và thấy kinh nghiệm của mình khá phù hợp. Mong có cơ hội trao đổi thêm với anh/chị.',
  'Tôi quan tâm đến vị trí này và sẵn sàng tham gia phỏng vấn trong tuần tới. CV đính kèm có chi tiết các dự án đã làm.',
  'Em mong muốn được làm việc trong môi trường chuyên nghiệp của công ty để phát triển thêm kỹ năng. Cảm ơn anh/chị đã xem hồ sơ.',
  null,
];
const HISTORY_NOTES = {
  PENDING: 'Hồ sơ vừa được nộp',
  VIEWED: null,
  INTERVIEW: 'Mời phỏng vấn vòng 1 qua Google Meet, thời gian chi tiết sẽ gửi qua email.',
  HIRED: 'Chúc mừng bạn! Bộ phận nhân sự sẽ liên hệ để trao đổi về offer.',
  REJECTED: 'Hồ sơ chưa phù hợp với yêu cầu hiện tại của vị trí.',
};
const HISTORY_PATH = {
  PENDING: ['PENDING'],
  VIEWED: ['PENDING', 'VIEWED'],
  INTERVIEW: ['PENDING', 'VIEWED', 'INTERVIEW'],
  HIRED: ['PENDING', 'VIEWED', 'INTERVIEW', 'HIRED'],
  REJECTED: ['PENDING', 'VIEWED', 'REJECTED'],
};

// ═════════════════════════════════════════════ Truy vấn ═════════════════════════════════════════════
let tx;
const select = (sql, replacements) => sequelize.query(sql, { replacements, type: 'SELECT', transaction: tx });
const one = async (sql, replacements) => (await select(sql, replacements))[0] || null;
const exec = async (sql, replacements) => { const [, meta] = await sequelize.query(sql, { replacements, transaction: tx }); return meta?.rowCount ?? 0; };
async function insert(table, rows, { json = [], arrays = [] } = {}) {
  if (!rows.length) return;
  const prepared = rows.map((r) => {
    const o = { ...r };
    for (const k of json) if (o[k] != null) o[k] = JSON.stringify(o[k]);
    for (const k of arrays) if (o[k]) o[k] = `{${o[k].map((v) => `"${String(v).replace(/(["\\])/g, '\\$1')}"`).join(',')}}`;
    return o;
  });
  await sequelize.getQueryInterface().bulkInsert(table, prepared, { transaction: tx });
}
const skillIds = async (names) => {
  const rows = await select('SELECT id, name FROM skills WHERE lower(name) IN (:names)', { names: names.map((n) => n.toLowerCase()) });
  return names.map((n) => rows.find((r) => r.name.toLowerCase() === n.toLowerCase())?.id).filter(Boolean);
};

const report = [];
const note = (s) => report.push(s);
const notifs = [];
const addNotif = (userId, type, title, message, link, when, read, meta = {}) => notifs.push({
  id: id('notif', notifs.length, userId), user_id: userId, type, title, message, link, is_read: read, metadata: { ...PREP, ...meta }, created_at: when,
});
const logs = [];
const addLog = (user, role, action, entityType, entityId, entityName, description, when, meta = {}, oldV = null, newV = null) => logs.push({
  id: id('log', logs.length), user_id: user.id, user_name: user.full_name, user_role: role, action, entity_type: entityType, entity_id: entityId,
  entity_name: entityName, old_value: oldV, new_value: newV, description, metadata: { ...PREP, ...meta }, ip_address: '27.72.101.45',
  user_agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', created_at: when,
});

// ═════════════════════════════════════════════ 0. Tài khoản, dọn dữ liệu của lần chạy trước ═════════════════════════════════════════════
async function loadContext() {
  const user = (email) => one('SELECT id, full_name FROM users WHERE email = :email', { email });
  const admin = await user(ACCOUNTS.admin);
  const employer = await user(ACCOUNTS.employer);
  const dev1 = await one('SELECT u.id, u.full_name, cp.id AS profile_id FROM users u JOIN candidate_profiles cp ON cp.user_id = u.id WHERE u.email = :email', { email: ACCOUNTS.dev1 });
  const fpt = employer && await one('SELECT id, name FROM companies WHERE user_id = :uid', { uid: employer.id });
  if (!admin || !employer || !fpt || !dev1) throw new Error('Thiếu tài khoản demo chính: admin@devhub.vn, employer@fpt.com (kèm doanh nghiệp), dev1@gmail.com (kèm hồ sơ ứng viên)');
  const interviewer = await one('SELECT id, name, default_meet_url FROM interviewers WHERE name = :name', { name: INTERVIEWER });
  const work = await one(`SELECT p.id, p.name, w.id AS ws_id FROM projects p JOIN workspaces w ON w.project_id = p.id WHERE p.name = :name AND p.status = 'IN_PROGRESS'`, { name: WORK_PROJECT });
  const recruit = await one(`SELECT p.id, p.name FROM projects p WHERE p.name = :name AND p.status = 'RECRUITING'`, { name: RECRUITING_PROJECT });
  return { admin, employer, dev1, fpt, interviewer, work, recruit };
}

const DEV1_TASK_KEYS = ['login', 'specialty', 'profile', 'pdf', 'schedule', 'chart', 'docs'];
const FPT_JOB_KEYS = ['fpt-fullstack', 'fpt-flutter', 'fpt-automation'];

async function cleanupPreviousRun(ctx) {
  await exec(`DELETE FROM notifications WHERE metadata->>'prep' = 'true'`);
  await exec(`DELETE FROM activity_logs WHERE metadata->>'prep' = 'true'`);
  // task, thành viên, vị trí, hồ sơ ứng tuyển dự án của dev1 (xóa task trước: nhật ký task tham chiếu tới thành viên)
  await exec('DELETE FROM tasks WHERE id IN (:ids)', { ids: DEV1_TASK_KEYS.map((k) => id('task', k)) });
  await exec('DELETE FROM workspace_members WHERE id = :id', { id: id('wm', 'dev1-kham') });
  await exec('DELETE FROM project_jobs WHERE id = :id', { id: id('pjob', 'kham-fullstack') });
  if (ctx.recruit) {
    await exec('DELETE FROM project_applications WHERE candidate_profile_id = :pid AND project_job_id IN (SELECT id FROM project_jobs WHERE project_id = :proj)', { pid: ctx.dev1.profile_id, proj: ctx.recruit.id });
  }
  await exec('DELETE FROM saved_jobs WHERE id IN (:ids)', { ids: [0, 1, 2].map((i) => id('saved-job', i)) });
  await exec('DELETE FROM saved_candidates WHERE id IN (:ids)', { ids: [0, 1, 2, 3].map((i) => id('saved-cand', i)) });
  // tin mới của FPT và hồ sơ ứng tuyển do script thêm
  const fptJobs = (await select('SELECT id FROM job_posts WHERE company_id = :co', { co: ctx.fpt.id })).map((r) => r.id);
  const appIds = [...fptJobs.flatMap((j) => [0, 1, 2, 3, 4, 5].map((s) => id('app', j, s))), id('app', 'dev1', 'fpt-fullstack'), id('app', 'dev1', 'other'), id('app', 'dev1', 'fpt-backend')];
  const prepJobs = [...FPT_JOB_KEYS, ...ENTRY_JOBS.map((j) => j.key)].map((k) => id('job', k));
  const apps = `SELECT id FROM applications WHERE id IN (:appIds) OR job_post_id IN (:prepJobs)`;
  await exec(`DELETE FROM application_status_history WHERE application_id IN (${apps})`, { appIds, prepJobs });
  await exec(`DELETE FROM applications WHERE id IN (${apps})`, { appIds, prepJobs });
  await exec('DELETE FROM saved_jobs WHERE job_post_id IN (:prepJobs)', { prepJobs });
  await exec('DELETE FROM job_post_skills WHERE job_post_id IN (:prepJobs)', { prepJobs });
  await exec('DELETE FROM job_posts WHERE id IN (:prepJobs)', { prepJobs });
}

// Người phỏng vấn chưa được phân công ca nào (tạo thử) → xóa cho danh sách gọn; luôn giữ người phỏng vấn đứng tên Admin
async function cleanupInterviewers(ctx) {
  const rows = await select(`SELECT id, name FROM interviewers i
    WHERE NOT EXISTS (SELECT 1 FROM project_applications pa WHERE pa.interviewer_id = i.id OR lower(pa.interviewer_name) = lower(i.name))
      AND lower(i.name) <> lower(:admin)`, { admin: ctx.admin.full_name });
  if (!rows.length) return;
  await exec('DELETE FROM interviewers WHERE id IN (:ids)', { ids: rows.map((r) => r.id) });
  note(`Xóa ${rows.length} người phỏng vấn chưa được phân công ca nào: ${rows.map((r) => r.name).join(', ')}`);
}

// Tài khoản doanh nghiệp đứng tên công ty (dữ liệu mẫu cũ đặt theo tên người phụ trách tuyển dụng).
// Chỉ đổi tài khoản mẫu (@demo.devhub.vn); nhật ký và thông báo cũ cũng đổi theo cho thống nhất.
async function renameEmployerAccounts() {
  const rows = await select(`SELECT u.id, u.full_name AS old, c.name AS new FROM companies c JOIN users u ON u.id = c.user_id
    WHERE u.full_name <> c.name AND u.email LIKE '%@demo.devhub.vn'`);
  for (const r of rows) {
    const p = { ...r, like: `%${r.old}%` };
    const sameName = await one('SELECT 1 AS x FROM users WHERE full_name = :old AND id <> :id', p);
    await exec('UPDATE users SET full_name = :new WHERE id = :id', p);
    await exec('UPDATE activity_logs SET user_name = :new WHERE user_id = :id AND user_name = :old', p);
    await exec(`UPDATE activity_logs SET entity_name = CASE WHEN entity_name = :old THEN :new ELSE entity_name END, description = replace(description, :old, :new)
      WHERE (user_id = :id OR entity_id = :id) AND (entity_name = :old OR description LIKE :like)`, p);
    if (!sameName) await exec('UPDATE notifications SET message = replace(message, :old, :new) WHERE message LIKE :like', p);
  }
  if (rows.length) note(`Đổi tên ${rows.length} tài khoản doanh nghiệp mẫu từ tên người sang tên công ty (${rows.map((r) => r.new).join(', ')})`);
}

// Tin cho người mới ở các công ty khác FPT (tạo lại mỗi lần chạy, mã cố định)
async function prepareEntryJobs() {
  const made = [];
  for (const J of ENTRY_JOBS) {
    const co = await one('SELECT id, user_id FROM companies WHERE name = :name', { name: J.company });
    if (!co) { note(`Bỏ qua tin "${J.title}": không có công ty ${J.company}`); continue; }
    const jid = id('job', J.key);
    const posted = ago(J.postedAgo);
    await insert('job_posts', [{
      id: jid, created_by_user_id: co.user_id, company_id: co.id, title: J.title, description: J.description, post_type: 'PARTNER', work_type: J.workType,
      location: J.location, salary_min: J.salary[0], salary_max: J.salary[1], quantity: J.qty, posted_at: posted, deadline: endOfDayVN(inDays(J.deadlineIn)),
      status: 'OPEN', view_count: 20 + Math.round(frac(jid, 'v') * 60), created_at: new Date(posted.getTime() - 0.5 * MS_DAY), updated_at: posted,
      requirements: J.requirements, benefits: ENTRY_BENEFITS, experience: J.experience, position_level: J.level, work_address: `Văn phòng ${J.location}`,
      working_time: 'Thứ 2 – Thứ 6 (8h30 – 17h30)', approved_at: posted,
    }]);
    await insert('job_post_skills', (await skillIds(J.skills)).map((s) => ({ job_post_id: jid, skill_id: s })));
    made.push(`${J.title} (${J.company})`);
  }
  note(`Thêm ${made.length} tin cho người mới: ${made.join('; ')}`);
}

// ═════════════════════════════════════════════ 1. Xóa dự án thử ═════════════════════════════════════════════
async function removeTrialProjects() {
  const rows = await select('SELECT p.id, p.name, w.id AS ws_id FROM projects p LEFT JOIN workspaces w ON w.project_id = p.id WHERE p.name IN (:names)', { names: TRIAL_PROJECTS });
  if (!rows.length) return note('Dự án thử A/B: không còn, bỏ qua');
  const ids = rows.flatMap((r) => [r.id, r.ws_id]).filter(Boolean);
  await exec(`DELETE FROM notifications WHERE metadata->>'project_id' IN (:ids) OR metadata->>'workspace_id' IN (:ids)`, { ids });
  // Xóa dự án kéo theo vị trí, hồ sơ ứng tuyển, workspace, thành viên, task (khóa ngoại ON DELETE CASCADE)
  await exec('DELETE FROM projects WHERE id IN (:ids)', { ids: rows.map((r) => r.id) });
  note(`Đã xóa ${rows.map((r) => `"${r.name}"`).join(', ')} cùng vị trí, hồ sơ ứng tuyển, workspace và task`);
}

// ═════════════════════════════════════════════ 2. Làm mới thời gian ═════════════════════════════════════════════
// Dời lịch sử trạng thái của một hồ sơ ứng tuyển về sau thời điểm nộp mới
async function retimeApplication(appId, applied) {
  const hist = await select('SELECT id FROM application_status_history WHERE application_id = :appId ORDER BY changed_at, id', { appId });
  const step = Math.max(0, Math.min(1.5 * MS_DAY, (NOW - applied - MS_HOUR) / Math.max(hist.length, 1)));
  let last = applied;
  for (const [i, h] of hist.entries()) {
    last = new Date(applied.getTime() + i * step);
    await exec('UPDATE application_status_history SET changed_at = :t WHERE id = :id', { t: last, id: h.id });
  }
  await exec('UPDATE applications SET applied_at = :applied, updated_at = :last WHERE id = :appId', { applied, last, appId });
}

async function refreshJobPosts() {
  const open = await select(`SELECT id FROM job_posts WHERE status = 'OPEN' ORDER BY posted_at DESC NULLS LAST, id`);
  for (const [i, j] of open.entries()) {
    const posted = ago(0.6 + (i / Math.max(open.length - 1, 1)) * 24 + frac(j.id, 'p') * 0.8); // tin mới nhất ~1 ngày, cũ nhất ~25 ngày
    const deadline = endOfDayVN(inDays(30 + Math.round(frac(j.id, 'd') * 40)));
    await exec('UPDATE job_posts SET posted_at = :posted, approved_at = :posted, created_at = :created, updated_at = :posted, deadline = :deadline WHERE id = :id',
      { id: j.id, posted, created: new Date(posted.getTime() - 0.6 * MS_DAY), deadline });
    const span = Math.max(NOW - posted - 2 * MS_HOUR, MS_HOUR);
    for (const a of await select('SELECT id FROM applications WHERE job_post_id = :job', { job: j.id })) {
      await retimeApplication(a.id, new Date(posted.getTime() + span * (0.05 + 0.9 * frac(a.id, 'a'))));
    }
  }
  const waiting = await select(`SELECT id FROM job_posts WHERE status IN ('PENDING_APPROVAL', 'DRAFT')`);
  for (const j of waiting) {
    const created = ago(0.5 + frac(j.id, 'c') * 2.5);
    await exec('UPDATE job_posts SET created_at = :created, updated_at = :created, posted_at = NULL, approved_at = NULL, deadline = :deadline WHERE id = :id',
      { id: j.id, created, deadline: endOfDayVN(inDays(45 + Math.round(frac(j.id, 'd') * 15))) });
  }
  note(`Tin đang tuyển: ${open.length} tin, đăng trong 1–25 ngày qua, hạn nộp ${dateVN(inDays(30))} → ${dateVN(inDays(70))}; ${waiting.length} tin chờ duyệt / bản nháp`);
}

// Dời toàn bộ dòng thời gian của một dự án (vị trí, hồ sơ, workspace, task, nhật ký) thêm `secs` giây; mốc đã xảy ra không vượt quá hiện tại
async function shiftProject(p, secs) {
  const r = { pid: p.id, s: secs };
  const I = 'make_interval(secs => :s)';
  const past = (col) => `${col} = LEAST(${col} + ${I}, now() - interval '1 minute')`;
  // nhật ký, thông báo: dời được thì dời, nếu dời sẽ vượt quá hiện tại thì giữ ngày cũ (không dồn về "vài phút trước")
  const history = (col) => `${col} = CASE WHEN ${col} + ${I} < now() - interval '1 hour' THEN ${col} + ${I} ELSE ${col} END`;
  const W = '(SELECT id FROM workspaces WHERE project_id = :pid)';
  const T = `(SELECT id FROM tasks WHERE workspace_id IN ${W})`;
  await exec(`UPDATE projects SET start_date = (start_date + ${I})::date, expected_end_date = (expected_end_date + ${I})::date, ${past('created_at')}, ${past('updated_at')} WHERE id = :pid`, r);
  await exec(`UPDATE project_jobs SET deadline = deadline + ${I}, ${past('created_at')}, ${past('updated_at')} WHERE project_id = :pid`, r);
  await exec(`UPDATE project_applications SET ${past('applied_at')}, ${past('updated_at')}, interview_time = interview_time + ${I}, ${past('interview_responded_at')},
      ${past('interview_evaluated_at')}, ${past('interview_reminder_sent_at')} WHERE project_job_id IN (SELECT id FROM project_jobs WHERE project_id = :pid)`, r);
  await exec(`UPDATE workspaces SET ${past('created_at')}, ${past('updated_at')} WHERE project_id = :pid`, r);
  await exec(`UPDATE workspace_members SET ${past('joined_at')} WHERE workspace_id IN ${W}`, r);
  await exec(`UPDATE workspace_columns SET ${past('created_at')}, ${past('updated_at')} WHERE workspace_id IN ${W}`, r);
  await exec(`UPDATE tasks SET deadline = deadline + ${I}, ${past('created_at')}, ${past('updated_at')}, ${past('reviewed_at')} WHERE workspace_id IN ${W}`, r);
  await exec(`UPDATE sub_tasks SET ${past('created_at')}, ${past('updated_at')} WHERE task_id IN ${T}`, r);
  await exec(`UPDATE task_comments SET ${past('created_at')}, ${past('updated_at')} WHERE task_id IN ${T}`, r);
  await exec(`UPDATE task_activities SET ${past('created_at')} WHERE task_id IN ${T}`, r);
  await exec(`UPDATE task_submissions SET ${past('submitted_at')} WHERE task_id IN ${T}`, r);
  await exec(`UPDATE payments SET ${past('created_at')}, ${past('paid_at')} WHERE workspace_member_id IN (SELECT id FROM workspace_members WHERE workspace_id IN ${W})`, r);
  await exec(`UPDATE activity_logs SET ${history('created_at')} WHERE metadata->>'project_id' = CAST(:pid AS text) OR metadata->>'workspace_id' IN (SELECT CAST(id AS text) FROM workspaces WHERE project_id = :pid)`, r);
  await exec(`UPDATE notifications SET ${history('created_at')} WHERE metadata->>'project_id' = CAST(:pid AS text) OR metadata->>'workspace_id' IN (SELECT CAST(id AS text) FROM workspaces WHERE project_id = :pid)`, r);
}

async function refreshRecruitingProjects(ctx) {
  const projects = await select(`SELECT id, name FROM projects WHERE status IN ('RECRUITING', 'PLANNING')`);
  for (const p of projects) {
    // Dời cả dòng thời gian để hồ sơ mới nhất rơi vào khoảng 3 giờ trước
    const { last } = await one('SELECT max(pa.applied_at) AS last FROM project_applications pa JOIN project_jobs pj ON pj.id = pa.project_job_id WHERE pj.project_id = :pid', { pid: p.id });
    if (last) { const shift = NOW - 3 * MS_HOUR - new Date(last); if (Math.abs(shift) > MS_HOUR) await shiftProject(p, Math.round(shift / 1000)); }
    // Vị trí đang tuyển: hạn nộp sau 30–40 ngày; dự án bắt đầu một tuần sau hạn nộp muộn nhất, kéo dài 75 ngày
    let lastDeadline = inDays(30);
    for (const j of await select(`SELECT id FROM project_jobs WHERE project_id = :pid AND status = 'OPEN'`, { pid: p.id })) {
      const deadline = endOfDayVN(inDays(30 + Math.round(frac(j.id, 'd') * 10)));
      if (deadline > lastDeadline) lastDeadline = deadline;
      await exec('UPDATE project_jobs SET deadline = :deadline WHERE id = :id', { deadline, id: j.id });
    }
    const start = new Date(lastDeadline.getTime() + 7 * MS_DAY);
    await exec('UPDATE projects SET start_date = :s, expected_end_date = :e WHERE id = :pid', { s: dateVN(start), e: dateVN(new Date(start.getTime() + 75 * MS_DAY)), pid: p.id });
    const APPS = 'SELECT pa.id FROM project_applications pa JOIN project_jobs pj ON pj.id = pa.project_job_id WHERE pj.project_id = :pid';
    // Phỏng vấn đã diễn ra (đã nhận / đã loại): giờ hành chính khoảng 1–2 ngày sau khi nộp, có kết quả sau giờ phỏng vấn
    const done = await select(`SELECT pa.id, pa.applied_at, pa.interview_responded_at, pa.interview_evaluated_at FROM project_applications pa
      JOIN project_jobs pj ON pj.id = pa.project_job_id WHERE pj.project_id = :pid AND pa.status <> 'INTERVIEW' AND pa.interview_time IS NOT NULL ORDER BY pa.id`, { pid: p.id });
    for (const [i, a] of done.entries()) {
      const hour = [9, 10, 14, 15, 16][i % 5]; // mỗi ca một khung giờ, tránh trùng lịch người phỏng vấn
      let applied = new Date(a.applied_at);
      let time = vnAt(weekday(new Date(applied.getTime() + 1.5 * MS_DAY)), hour);
      if (time > ago(0.2)) { applied = ago(4 + frac(a.id, 'ap') * 2); time = vnAt(weekday(new Date(applied.getTime() + 1.5 * MS_DAY)), hour); }
      const evaluated = a.interview_evaluated_at ? new Date(time.getTime() + (1 + frac(a.id, 'ev') * 2) * MS_HOUR) : null;
      await exec(`UPDATE project_applications SET applied_at = :applied, interview_time = :time, interview_responded_at = :responded,
          interview_evaluated_at = :evaluated, interview_reminder_sent_at = :reminded, updated_at = :updated WHERE id = :id`, {
        id: a.id, applied, time, evaluated, reminded: new Date(time.getTime() - MS_HOUR),
        responded: a.interview_responded_at ? new Date(applied.getTime() + 0.5 * MS_DAY) : null, updated: evaluated || new Date(time.getTime() + 2 * MS_HOUR),
      });
    }
    // Có hồ sơ mới chờ duyệt: chưa có thì chuyển 2 hồ sơ đang xem xét gần nhất về "chờ duyệt"
    const { pending } = await one(`SELECT count(*)::int AS pending FROM project_applications WHERE id IN (${APPS}) AND status = 'PENDING'`, { pid: p.id });
    if (!pending) {
      await exec(`UPDATE project_applications SET status = 'PENDING', updated_at = applied_at WHERE id IN (
        SELECT pa.id FROM project_applications pa JOIN project_jobs pj ON pj.id = pa.project_job_id WHERE pj.project_id = :pid AND pa.status = 'REVIEWING' ORDER BY pa.applied_at DESC LIMIT 2)`, { pid: p.id });
    }
    // Đủ 3 ca phỏng vấn sắp tới (không tính dev1): chưa đủ thì mời phỏng vấn các hồ sơ đang xem xét nộp sớm nhất
    const { iv } = await one(`SELECT count(*)::int AS iv FROM project_applications WHERE id IN (${APPS}) AND status = 'INTERVIEW' AND candidate_profile_id <> :dev1`, { pid: p.id, dev1: ctx.dev1.profile_id });
    if (iv < 3) {
      await exec(`UPDATE project_applications SET status = 'INTERVIEW', interview_note = COALESCE(interview_note, 'Phỏng vấn kỹ thuật 45 phút: trao đổi kinh nghiệm và làm bài tập ngắn.') WHERE id IN (
        SELECT pa.id FROM project_applications pa JOIN project_jobs pj ON pj.id = pa.project_job_id WHERE pj.project_id = :pid AND pa.status = 'REVIEWING' ORDER BY pa.applied_at LIMIT :n)`, { pid: p.id, n: 3 - iv });
    }
    // Lịch phỏng vấn sắp tới: sau 15–24 ngày, giờ hành chính; ca đầu tiên ứng viên xin dời lịch, các ca khác đã xác nhận
    const interviews = await select(`SELECT pa.id, pa.applied_at FROM project_applications pa JOIN project_jobs pj ON pj.id = pa.project_job_id
      WHERE pj.project_id = :pid AND pa.status = 'INTERVIEW' AND pa.candidate_profile_id <> :dev1 ORDER BY pa.applied_at, pa.id`, { pid: p.id, dev1: ctx.dev1.profile_id });
    for (const [i, a] of interviews.entries()) {
      const time = vnAt(weekday(inDays(15 + i * 3 + Math.round(frac(a.id, 'iv') * 2))), [9, 14, 10, 15][i % 4], frac(a.id, 'm') > 0.5 ? 30 : 0);
      const reschedule = i === 0;
      await exec(`UPDATE project_applications SET interview_time = :time, interview_duration = COALESCE(interview_duration, 45),
          interviewer_id = COALESCE(interviewer_id, :iid), interviewer_name = COALESCE(interviewer_name, :iname), meet_url = COALESCE(meet_url, :meet),
          interview_response = :resp, interview_responded_at = :responded, candidate_reschedule_note = :rnote,
          interview_result = NULL, interview_score = NULL, interview_criteria_scores = NULL, interview_feedback = NULL, interview_evaluated_at = NULL,
          interview_reminder_sent_at = :scheduled, updated_at = :responded WHERE id = :id`, {
        id: a.id, time, iid: ctx.interviewer?.id || null, iname: ctx.interviewer?.name || null, meet: ctx.interviewer?.default_meet_url || null,
        resp: reschedule ? 'RESCHEDULE_REQUESTED' : 'CONFIRMED', responded: ago(reschedule ? 0.4 : 1 + frac(a.id, 'r') * 2),
        rnote: reschedule ? 'Em có lịch thi cuối kỳ vào buổi sáng hôm đó, xin dời sang buổi chiều cùng ngày hoặc ngày hôm sau ạ.' : null,
        scheduled: ago(2.5),
      });
    }
    note(`Dự án đang tuyển "${p.name}": hạn nộp đến ${dateVN(lastDeadline)}, bắt đầu ${dateVN(start)}, ${interviews.length} lịch phỏng vấn sắp tới (1 ca xin dời lịch)`);
  }
}

async function refreshInProgressProjects() {
  const projects = await select(`SELECT p.id, p.name, w.id AS ws_id FROM projects p JOIN workspaces w ON w.project_id = p.id WHERE p.status = 'IN_PROGRESS'`);
  for (const p of projects) {
    const { last } = await one(`SELECT max(t) AS last FROM (
        SELECT max(a.created_at) AS t FROM task_activities a JOIN tasks k ON k.id = a.task_id WHERE k.workspace_id = :ws
        UNION ALL SELECT max(updated_at) FROM tasks WHERE workspace_id = :ws
        UNION ALL SELECT max(s.submitted_at) FROM task_submissions s JOIN tasks k ON k.id = s.task_id WHERE k.workspace_id = :ws) x`, { ws: p.ws_id });
    // Hoạt động gần nhất của nhóm rơi vào khoảng nửa ngày trước
    if (last) { const shift = NOW - 0.4 * MS_DAY - new Date(last); if (shift > MS_HOUR) await shiftProject(p, Math.round(shift / 1000)); }
    await exec('UPDATE projects SET expected_end_date = GREATEST(expected_end_date, CAST(:end AS date)) WHERE id = :pid', { end: dateVN(inDays(70)), pid: p.id });
    // Task chưa xong: hạn còn ít nhất 3 tuần; task chờ duyệt: hạn trong vài ngày tới
    for (const t of await select(`SELECT id, status FROM tasks WHERE workspace_id = :ws AND status IN ('TODO', 'IN_PROGRESS', 'REVIEW')`, { ws: p.ws_id })) {
      const review = t.status === 'REVIEW';
      const deadline = endOfDayVN(review ? inDays(2 + Math.round(frac(t.id, 'dl') * 3)) : inDays(21 + Math.round(frac(t.id, 'dl') * 30)));
      await exec('UPDATE tasks SET deadline = :deadline WHERE id = :id AND (deadline IS NULL OR deadline < :min)', { deadline, id: t.id, min: review ? NOW : inDays(21) });
    }
    const { s, e } = await one('SELECT start_date AS s, expected_end_date AS e FROM projects WHERE id = :pid', { pid: p.id });
    note(`Dự án đang triển khai "${p.name}": ${s} → ${e}, task chưa xong có hạn sau ${dateVN(inDays(21))}`);
  }
}

// ═════════════════════════════════════════════ 3. FPT Software ═════════════════════════════════════════════
const FPT_LOGO = '/uploads/images/demo-logo-fpt.png';
const FPT_DESCRIPTION = `FPT Software là công ty thành viên của Tập đoàn FPT, chuyên cung cấp dịch vụ phát triển phần mềm và chuyển đổi số cho khách hàng trong và ngoài nước.

Lĩnh vực chính:
- Phát triển, bảo trì phần mềm theo yêu cầu cho khách hàng Nhật Bản, Mỹ, châu Âu và châu Á – Thái Bình Dương
- Chuyển đổi số: điện toán đám mây, dữ liệu và trí tuệ nhân tạo
- Kiểm thử phần mềm và vận hành hệ thống

Môi trường làm việc:
- Làm việc theo Agile/Scrum, có mentor kèm cặp cho bạn mới ra trường
- Đào tạo nội bộ thường xuyên, hỗ trợ chi phí thi chứng chỉ quốc tế
- Văn phòng tại F-Town 3, Khu Công nghệ cao, TP. Thủ Đức, TP. Hồ Chí Minh`;

const FPT_BENEFITS = `- Lương tháng 13 và thưởng theo kết quả dự án
- Bảo hiểm xã hội, y tế đầy đủ; gói bảo hiểm sức khỏe FPT Care
- Khám sức khỏe định kỳ, nghỉ phép 12 ngày/năm
- Đào tạo nội bộ, hỗ trợ chi phí thi chứng chỉ quốc tế
- Câu lạc bộ thể thao, team building hằng quý`;

// Tin cho người mới (thực tập / fresher / junior) hướng React – Node.js: sinh viên mới ra trường như dev1 (~0,9 năm)
// được gợi ý các tin vừa sức, các tin Senior lùi xuống dưới. Công ty nào không có trong DB thì bỏ qua.
const ENTRY_BENEFITS = `- Có mentor kèm cặp, lộ trình lên Junior sau 6–12 tháng
- Đánh giá lương 2 lần/năm, thưởng theo kết quả công việc
- Bảo hiểm đầy đủ sau thời gian thử việc, khám sức khỏe định kỳ
- Được cấp laptop, hỗ trợ chi phí học khóa học và thi chứng chỉ`;
const ENTRY_JOBS = [
  {
    key: 'entry-fe-intern', company: 'Tiki', title: 'Thực tập sinh Frontend Developer (ReactJS)', level: 'INTERN', experience: 'NONE', workType: 'FULL_TIME',
    salary: [4000000, 6000000], qty: 3, postedAgo: 1.4, deadlineIn: 40, location: 'TP. Hồ Chí Minh',
    skills: ['React', 'JavaScript', 'HTML/CSS', 'Tailwind CSS', 'Git', 'REST API'],
    description: `Tham gia nhóm phát triển giao diện trang quản lý người bán, làm việc cùng Frontend Developer và Designer.

Bạn sẽ:
- Dựng giao diện từ thiết kế Figma bằng ReactJS và Tailwind CSS
- Gọi REST API, hiển thị và kiểm tra dữ liệu trên giao diện
- Sửa lỗi giao diện, viết tài liệu cho component dùng chung
- Tham gia họp sprint và review code cùng mentor`,
    requirements: `- Sinh viên năm 3, năm 4 hoặc mới tốt nghiệp ngành CNTT, không yêu cầu kinh nghiệm đi làm
- Nắm vững HTML/CSS, JavaScript; đã làm dự án cá nhân hoặc đồ án với ReactJS
- Biết dùng Git cơ bản
- Làm toàn thời gian tối thiểu 3 tháng`,
  },
  {
    key: 'entry-be-fresher', company: 'MoMo', title: 'Fresher Backend Developer (Node.js)', level: 'FRESHER', experience: 'UNDER_1', workType: 'FULL_TIME',
    salary: [10000000, 14000000], qty: 2, postedAgo: 2.9, deadlineIn: 45, location: 'TP. Hồ Chí Minh',
    skills: ['Node.js', 'Express.js', 'PostgreSQL', 'REST API', 'Git', 'Docker'],
    description: `Tham gia phát triển các dịch vụ backend cho tính năng ưu đãi và tích điểm.

Bạn sẽ:
- Xây dựng REST API bằng Node.js (Express), lưu trữ trên PostgreSQL
- Viết unit test, đọc log và sửa lỗi cùng nhóm
- Đóng gói dịch vụ bằng Docker để chạy trên môi trường kiểm thử
- Được mentor hướng dẫn quy trình review code và triển khai`,
    requirements: `- Dưới 1 năm kinh nghiệm hoặc mới tốt nghiệp ngành CNTT
- Đã làm đồ án hoặc thực tập với Node.js/Express và một hệ quản trị CSDL (PostgreSQL, MySQL)
- Hiểu RESTful API, biết viết câu truy vấn SQL cơ bản
- Biết Git; biết Docker là lợi thế`,
  },
  {
    key: 'entry-fs-junior', company: 'VNPAY', title: 'Junior Fullstack Developer (React / Node.js)', level: 'JUNIOR', experience: 'Y1_2', workType: 'FULL_TIME',
    salary: [14000000, 20000000], qty: 2, postedAgo: 4.6, deadlineIn: 50, location: 'TP. Hồ Chí Minh',
    skills: ['React', 'Node.js', 'TypeScript', 'PostgreSQL', 'REST API', 'Git'],
    description: `Phát triển cổng quản trị cho đối tác bán hàng: từ giao diện React đến API Node.js.

Bạn sẽ:
- Làm tính năng trọn vẹn: giao diện, API và cơ sở dữ liệu
- Viết test, tham gia review code và cải thiện hiệu năng trang
- Phối hợp với QA để kiểm thử trước khi phát hành`,
    requirements: `- Từ 1 năm kinh nghiệm (tính cả thực tập, dự án freelance) với React và Node.js
- Biết TypeScript, PostgreSQL hoặc MySQL
- Hiểu RESTful API, xác thực bằng JWT
- Sử dụng Git thành thạo, chủ động trao đổi khi gặp vướng mắc`,
  },
  {
    key: 'entry-fe-fresher', company: 'Be Group', title: 'Fresher Frontend Developer (React / Next.js)', level: 'FRESHER', experience: 'UNDER_1', workType: 'FULL_TIME',
    salary: [10000000, 13000000], qty: 2, postedAgo: 6.3, deadlineIn: 42, location: 'TP. Hồ Chí Minh',
    skills: ['React', 'Next.js', 'TypeScript', 'Tailwind CSS', 'Redux', 'Git'],
    description: `Phát triển giao diện web cho trang đặt xe và trang khuyến mãi.

Bạn sẽ:
- Xây dựng trang bằng React/Next.js, quản lý state bằng Redux
- Tối ưu hiển thị trên điện thoại và tốc độ tải trang
- Viết component dùng chung theo thiết kế của nhóm Design`,
    requirements: `- Dưới 1 năm kinh nghiệm hoặc mới tốt nghiệp, có sản phẩm React để trình bày (GitHub hoặc link demo)
- Nắm chắc JavaScript, biết TypeScript cơ bản
- Biết Tailwind CSS hoặc một thư viện CSS tương tự
- Ham học hỏi, chịu khó đọc tài liệu tiếng Anh`,
  },
];

const FPT_NEW_JOBS = [
  {
    key: 'fpt-fullstack', status: 'OPEN', title: 'Fullstack Developer (Node.js/React)', level: 'JUNIOR', experience: 'Y1_2', workType: 'FULL_TIME',
    salary: [15000000, 25000000], qty: 2, postedAgo: 2.2, deadlineIn: 45, skills: ['Node.js', 'React', 'PostgreSQL', 'TypeScript', 'REST API', 'Docker'],
    description: `FPT Software tuyển Fullstack Developer tham gia dự án xây dựng cổng thông tin khách hàng cho một đối tác bảo hiểm tại Nhật Bản.

Bạn sẽ:
- Phát triển tính năng từ giao diện React đến API Node.js và cơ sở dữ liệu PostgreSQL
- Viết unit test, tham gia review code cùng nhóm
- Phối hợp với BA và QA để làm rõ yêu cầu, ước lượng công việc theo sprint
- Hỗ trợ triển khai bằng Docker trên môi trường kiểm thử`,
    requirements: `- Từ 1 năm kinh nghiệm phát triển web với Node.js (Express/NestJS) và React
- Hiểu RESTful API, biết thiết kế bảng và viết truy vấn SQL
- Biết TypeScript, Git; có kinh nghiệm Docker là lợi thế
- Đọc hiểu tài liệu tiếng Anh, chủ động trao đổi và báo cáo tiến độ`,
  },
  {
    key: 'fpt-flutter', status: 'PENDING_APPROVAL', title: 'Mobile Developer (Flutter)', level: 'MIDDLE', experience: 'Y2_5', workType: 'FULL_TIME',
    salary: [20000000, 32000000], qty: 2, createdAgo: 0.8, deadlineIn: 50, skills: ['Flutter', 'Firebase', 'REST API', 'Git'],
    description: `FPT Software tuyển Mobile Developer (Flutter) phát triển ứng dụng ví điện tử cho khách hàng khu vực Đông Nam Á.

Bạn sẽ:
- Xây dựng tính năng mới trên ứng dụng Flutter (Android và iOS)
- Tích hợp API, thông báo đẩy và thanh toán
- Tối ưu hiệu năng, phát hành ứng dụng lên App Store và Google Play`,
    requirements: `- Từ 2 năm kinh nghiệm Flutter, đã phát hành ít nhất 1 ứng dụng
- Nắm vững quản lý state (Bloc/Provider), tích hợp REST API
- Có kinh nghiệm Firebase, CI/CD cho ứng dụng di động là lợi thế`,
  },
  {
    key: 'fpt-automation', status: 'DRAFT', title: 'Automation Tester (Selenium/Cypress)', level: 'JUNIOR', experience: 'Y1_2', workType: 'FULL_TIME',
    salary: [14000000, 22000000], qty: 1, createdAgo: 1.6, deadlineIn: 55, skills: ['Selenium', 'Cypress', 'Manual Testing', 'Postman'],
    description: `FPT Software tuyển Automation Tester cho nhóm kiểm thử sản phẩm thương mại điện tử.

Bạn sẽ:
- Viết và duy trì kịch bản kiểm thử tự động bằng Selenium hoặc Cypress
- Kiểm thử API bằng Postman, báo cáo lỗi trên Jira`,
    requirements: `- Từ 1 năm kinh nghiệm kiểm thử phần mềm
- Biết viết kịch bản tự động bằng Selenium/Cypress
- Hiểu quy trình kiểm thử, viết test case rõ ràng`,
  },
];
// Ứng viên mẫu thêm vào từng tin đang tuyển của FPT (ngoài các hồ sơ đã có)
const FPT_APPLICANTS = {
  'Fullstack Developer (Node.js/React)': ['PENDING', 'VIEWED', 'INTERVIEW'],
  'Backend Node.js Engineer (Remote)': ['PENDING', 'VIEWED', 'REJECTED'],
  'Java Backend Developer': ['PENDING', 'VIEWED', 'INTERVIEW'],
  'Fresher QA/QC Tester': ['PENDING', 'PENDING', 'VIEWED'],
  'DevOps Engineer (Remote)': ['PENDING'],
};
const BACKEND_JOB = {
  title: 'Backend Node.js Engineer (Remote)',
  description: `FPT Software tuyển kỹ sư Backend Node.js làm việc từ xa cho dự án nền tảng đặt lịch dịch vụ của khách hàng Singapore.

Bạn sẽ:
- Thiết kế và phát triển API bằng Node.js (Express), cơ sở dữ liệu PostgreSQL
- Tối ưu truy vấn, viết unit test và integration test
- Tham gia review code, hỗ trợ triển khai bằng Docker`,
  requirements: `- Từ 2 năm kinh nghiệm Node.js, thành thạo Express và PostgreSQL
- Hiểu RESTful API, xác thực JWT, phân quyền
- Biết Docker, Git; chủ động làm việc từ xa và báo cáo tiến độ hằng ngày`,
  skills: ['Node.js', 'Express.js', 'PostgreSQL', 'REST API', 'Docker'],
};

async function insertApplication({ appId, profileId, jobId, cvUrl, status, applied, cover, notes = {} }) {
  const pathSt = HISTORY_PATH[status];
  const step = Math.max(0, Math.min(MS_DAY, (NOW - applied - MS_HOUR) / pathSt.length));
  const history = pathSt.map((s, i) => ({ id: id('hist', appId, i), application_id: appId, status: s, note: notes[s] !== undefined ? notes[s] : HISTORY_NOTES[s], changed_at: new Date(applied.getTime() + i * step) }));
  await insert('applications', [{ id: appId, candidate_profile_id: profileId, job_post_id: jobId, cover_letter: cover, cv_url: cvUrl, status, applied_at: applied, updated_at: history[history.length - 1].changed_at }]);
  await insert('application_status_history', history);
  return history[history.length - 1].changed_at;
}

async function prepareFpt(ctx) {
  const { fpt, employer, admin } = ctx;
  if (/softwave/i.test(employer.full_name)) {
    await exec('UPDATE users SET full_name = :name WHERE id = :id', { name: 'FPT Software', id: employer.id });
    note(`Sửa tên tài khoản employer@fpt.com "${employer.full_name}" → "FPT Software"`);
    employer.full_name = 'FPT Software';
  }
  // Logo công ty: logo demo tự vẽ (file nằm trong git nên Railway cũng có).
  // Ảnh đại diện tài khoản doanh nghiệp dùng chung logo, trừ khi đã tự đặt ảnh khác.
  const logoFile = path.join(__dirname, '..', 'uploads', 'images', path.basename(FPT_LOGO));
  if (!fs.existsSync(logoFile)) throw new Error(`Thiếu file logo ${logoFile}`);
  const { logo_url: oldLogo } = (await one('SELECT logo_url FROM companies WHERE id = :id', { id: fpt.id })) || {};
  if (oldLogo !== FPT_LOGO) {
    await exec('UPDATE companies SET logo_url = :logo WHERE id = :id', { logo: FPT_LOGO, id: fpt.id });
    note(`Đổi logo FPT Software → ${FPT_LOGO}`);
  }
  await exec('UPDATE users SET avatar_url = :logo WHERE id = :id AND (avatar_url IS NULL OR avatar_url = :old)', { logo: FPT_LOGO, old: oldLogo || '', id: employer.id });
  await exec(`UPDATE companies SET description = :d, company_email_verified = true, website = COALESCE(NULLIF(website, ''), 'https://fptsoftware.com'),
      email = COALESCE(NULLIF(email, ''), 'tuyendung@fpt.com'), verification_status = 'VERIFIED' WHERE id = :id`, { d: FPT_DESCRIPTION, id: fpt.id });

  // Tin "Backend Node.js Engineer (Remote)" chỉ có 1 dòng mô tả → bổ sung nội dung và kỹ năng
  const backend = await one('SELECT id, description FROM job_posts WHERE company_id = :co AND title = :t', { co: fpt.id, t: BACKEND_JOB.title });
  if (backend && (backend.description || '').length < 150) {
    await exec('UPDATE job_posts SET description = :d, requirements = :r, benefits = COALESCE(benefits, :b) WHERE id = :id', { d: BACKEND_JOB.description, r: BACKEND_JOB.requirements, b: FPT_BENEFITS, id: backend.id });
  }
  if (backend && !(await one('SELECT 1 AS x FROM job_post_skills WHERE job_post_id = :id', { id: backend.id }))) {
    await insert('job_post_skills', (await skillIds(BACKEND_JOB.skills)).map((s) => ({ job_post_id: backend.id, skill_id: s })));
  }

  // Tin mới: 1 đang tuyển, 1 chờ duyệt, 1 bản nháp
  for (const J of FPT_NEW_JOBS) {
    const jid = id('job', J.key);
    const open = J.status === 'OPEN';
    const posted = open ? ago(J.postedAgo) : null;
    const created = open ? new Date(posted.getTime() - 0.5 * MS_DAY) : ago(J.createdAgo);
    await insert('job_posts', [{
      id: jid, created_by_user_id: employer.id, company_id: fpt.id, title: J.title, description: J.description, post_type: 'PARTNER', work_type: J.workType,
      location: 'TP. Hồ Chí Minh', salary_min: J.salary[0], salary_max: J.salary[1], quantity: J.qty, posted_at: posted, deadline: endOfDayVN(inDays(J.deadlineIn)),
      status: J.status, view_count: open ? 46 : 0, created_at: created, updated_at: posted || created, requirements: J.requirements, benefits: FPT_BENEFITS,
      experience: J.experience, position_level: J.level, work_address: 'F-Town 3, Khu Công nghệ cao, TP. Thủ Đức, TP. Hồ Chí Minh',
      working_time: 'Thứ 2 – Thứ 6 (8h30 – 17h30)', approved_at: posted,
    }]);
    await insert('job_post_skills', (await skillIds(J.skills)).map((s) => ({ job_post_id: jid, skill_id: s })));
    if (open) addNotif(employer.id, 'JOB_APPROVED', 'Tin tuyển dụng đã được duyệt', `Tin "${J.title}" đã được duyệt và đang hiển thị cho ứng viên.`, '/employer/jobs', posted, true, { job_post_id: jid });
    if (J.status === 'PENDING_APPROVAL') {
      addNotif(employer.id, 'JOB_PENDING', 'Tin đã được gửi duyệt', `Tin "${J.title}" đang chờ Admin duyệt. Bạn sẽ nhận thông báo ngay khi có kết quả.`, '/employer/jobs', created, true, { job_post_id: jid });
      addNotif(admin.id, 'JOB_PENDING', 'Tin tuyển dụng mới chờ duyệt', `${fpt.name} vừa đăng tin "${J.title}" và đang chờ bạn duyệt.`, '/admin/jobs', created, false, { job_post_id: jid });
    }
  }

  // Hồ sơ ứng tuyển mẫu cho các tin đang tuyển của FPT
  const jobs = await select(`SELECT id, title, posted_at FROM job_posts WHERE company_id = :co AND status = 'OPEN'`, { co: fpt.id });
  const used = new Map();
  const interviewed = [];
  let added = 0;
  for (const job of jobs) {
    const plan = FPT_APPLICANTS[job.title] || [];
    if (!plan.length) continue;
    const candidates = await select(`SELECT cp.id AS profile_id, u.id AS user_id, u.full_name, cv.file_url,
        (SELECT count(*) FROM candidate_skills cs WHERE cs.candidate_profile_id = cp.id AND cs.skill_id IN (SELECT skill_id FROM job_post_skills WHERE job_post_id = :job))::int AS overlap
      FROM candidate_profiles cp JOIN users u ON u.id = cp.user_id
      LEFT JOIN candidate_cvs cv ON cv.candidate_profile_id = cp.id AND cv.is_default
      WHERE ${SAMPLE_CANDIDATE} AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_post_id = :job AND a.candidate_profile_id = cp.id)`, { job: job.id });
    candidates.sort((a, b) => b.overlap - a.overlap || frac(job.id, a.profile_id) - frac(job.id, b.profile_id));
    const picks = candidates.filter((c) => (used.get(c.profile_id) || 0) < 2).slice(0, plan.length);
    const posted = new Date(job.posted_at);
    const span = Math.max(NOW - posted - 3 * MS_HOUR, MS_HOUR);
    for (const [s, c] of picks.entries()) {
      used.set(c.profile_id, (used.get(c.profile_id) || 0) + 1);
      const status = plan[s];
      // hồ sơ chờ duyệt là hồ sơ mới nhất; hồ sơ đã xử lý nộp sớm hơn
      const applied = status === 'PENDING'
        ? new Date(Math.max(posted.getTime() + MS_HOUR, NOW - (0.15 + frac(job.id, s, 'p') * 1.6) * MS_DAY))
        : new Date(posted.getTime() + span * (0.05 + 0.4 * frac(job.id, s, 'a')));
      const appId = id('app', job.id, s);
      await insertApplication({ appId, profileId: c.profile_id, jobId: job.id, cvUrl: c.file_url, status, applied, cover: COVER_LETTERS[Math.floor(frac(appId, 'cl') * COVER_LETTERS.length)] });
      added++;
      if (status === 'PENDING') addNotif(employer.id, 'APPLICATION_SUBMITTED', 'Có hồ sơ ứng tuyển mới', `${c.full_name} vừa nộp hồ sơ vào vị trí "${job.title}".`, `/employer/jobs/${job.id}?tab=applications`, applied, frac(appId, 'read') > 0.6, { application_id: appId });
      if (status === 'INTERVIEW') interviewed.push(c);
    }
  }
  note(`FPT Software: thêm 3 tin (đang tuyển, chờ duyệt, bản nháp) và ${added} hồ sơ ứng tuyển mẫu ở các trạng thái`);

  // Ứng viên đã lưu: dev1 và các ứng viên đang mời phỏng vấn
  const saved = [ctx.dev1.profile_id, ...interviewed.map((c) => c.profile_id)].slice(0, 4);
  for (const [i, pid] of saved.entries()) {
    await exec(`INSERT INTO saved_candidates (id, user_id, candidate_profile_id, created_at) VALUES (:id, :uid, :pid, :at) ON CONFLICT DO NOTHING`,
      { id: id('saved-cand', i), uid: employer.id, pid, at: ago(0.5 + i * 1.3) });
  }
}

// ═════════════════════════════════════════════ 4. Ứng viên dev1 ═════════════════════════════════════════════
const DEV1_PROFILE = {
  professional_title: 'Fullstack Developer (Node.js / React)',
  introduction: 'Lập trình viên Fullstack với hơn 1 năm kinh nghiệm thực tế qua thực tập và dự án freelance. Làm tốt với Node.js, Express, React và PostgreSQL; biết đóng gói và triển khai bằng Docker. Quen làm việc theo Scrum, chủ động báo cáo tiến độ và mong muốn tham gia các dự án thực tế để phát triển lên vị trí Middle.',
  phone: '0901234567',
  address: 'TP. Hồ Chí Minh',
};
const DEV1_SKILLS = [
  ['JavaScript', 'ADVANCED', 2], ['TypeScript', 'INTERMEDIATE', 1], ['Node.js', 'ADVANCED', 2], ['Express.js', 'ADVANCED', 2], ['React', 'ADVANCED', 2],
  ['PostgreSQL', 'INTERMEDIATE', 2], ['MySQL', 'INTERMEDIATE', 1], ['REST API', 'ADVANCED', 2], ['Tailwind CSS', 'INTERMEDIATE', 1],
  ['Docker', 'BEGINNER', 1], ['Git', 'INTERMEDIATE', 2], ['Agile/Scrum', 'INTERMEDIATE', 1],
];
const DEV1_EXPERIENCES = [
  {
    key: 'phuongnam', type: 'COMPANY', job_title: 'Thực tập sinh Fullstack Developer', company_name: 'Công ty TNHH Phần mềm Phương Nam', start_date: '2025-06-01', end_date: '2025-09-30',
    description: 'Thực tập 4 tháng trong nhóm phát triển sản phẩm nội bộ, làm việc theo Scrum.',
    tasks: ['Phát triển các màn hình quản lý đơn hàng nội bộ bằng React', 'Viết API REST và unit test bằng Jest', 'Tham gia họp daily và sprint review'],
    technologies: ['React', 'Node.js', 'MySQL', 'Git'],
  },
  {
    key: 'donhang', parent: 'phuongnam', type: 'PROJECT', job_title: 'Thành viên phát triển', company_name: 'Hệ thống quản lý đơn hàng nội bộ', start_date: '2025-07-01', end_date: '2025-09-30',
    description: 'Đội 5 người, xây dựng hệ thống quản lý đơn hàng thay cho bảng tính Excel.',
    tasks: ['Làm màn hình danh sách, chi tiết và lọc đơn hàng', 'Viết API phân trang, tìm kiếm đơn hàng'],
    technologies: ['React', 'Express.js', 'MySQL'],
  },
  {
    key: 'caphe', type: 'FREELANCE', job_title: 'Fullstack Developer', company_name: 'Website đặt bàn cho chuỗi quán cà phê', start_date: '2025-10-01', end_date: '2026-01-31',
    description: 'Nhận làm trọn gói website đặt bàn và quản lý đơn cho chuỗi 3 quán cà phê.',
    tasks: ['Xây dựng trang đặt bàn và trang quản lý đơn bằng React, Tailwind CSS', 'Viết API Node.js/Express, thiết kế cơ sở dữ liệu PostgreSQL', 'Đóng gói bằng Docker và triển khai lên máy chủ của khách hàng'],
    technologies: ['React', 'Tailwind CSS', 'Node.js', 'Express.js', 'PostgreSQL', 'Docker'],
  },
  {
    key: 'chitieu', type: 'PERSONAL', job_title: 'Tác giả dự án', company_name: 'Ứng dụng quản lý chi tiêu cá nhân (PWA)', start_date: '2026-03-01', end_date: '2026-05-31',
    description: 'Dự án cá nhân: ghi thu chi, đặt ngân sách theo tháng, biểu đồ thống kê.',
    tasks: ['Đăng nhập bằng JWT, phân quyền theo người dùng', 'Dùng được khi mất mạng nhờ service worker'],
    technologies: ['React', 'TypeScript', 'Node.js', 'PostgreSQL'],
  },
];
// Task của dev1 trong dự án đặt lịch khám. Mốc thời gian tính bằng số ngày trước hôm nay (âm = sau hôm nay)
const DEV1_TASKS = [
  { key: 'login', title: 'Trang đăng nhập và đăng ký tài khoản bệnh nhân', status: 'DONE', priority: 'HIGH', hours: 12, actual: 13, labels: ['Frontend', 'Feature'], created: 31, started: 30, submitted: [24], reviewed: 23, deadline: 22,
    subs: ['Form đăng ký có kiểm tra dữ liệu', 'Đăng nhập, ghi nhớ phiên', 'Quên mật khẩu'], note: 'Đạt yêu cầu, giao diện gọn và rõ ràng.' },
  { key: 'specialty', title: 'Ghép API danh sách chuyên khoa vào trang chủ', status: 'DONE', priority: 'MEDIUM', hours: 8, actual: 9.5, labels: ['Frontend'], created: 22, started: 20, submitted: [15, 13], reviewed: 12, deadline: 11,
    subs: ['Gọi API và hiển thị danh sách', 'Trạng thái đang tải và lỗi'], note: 'Đã bổ sung trạng thái trống, ổn rồi.', revision: 'Danh sách trống khi chưa có chuyên khoa, bạn bổ sung thông báo trống giúp nhé.' },
  { key: 'profile', title: 'Trang hồ sơ bệnh nhân và lịch sử khám', status: 'REVIEW', priority: 'HIGH', hours: 16, actual: 15, labels: ['Frontend', 'Feature'], created: 12, started: 10, submitted: [0.3], deadline: -3,
    subs: ['Thông tin cá nhân, sửa hồ sơ', 'Danh sách lịch sử khám, lọc theo thời gian', 'Xem chi tiết một lần khám'], comment: 'Em đã nộp, link PR ở phần sản phẩm. Nhờ anh/chị duyệt giúp em.' },
  { key: 'pdf', title: 'Xuất phiếu hẹn khám ra file PDF', status: 'IN_PROGRESS', priority: 'MEDIUM', hours: 10, labels: ['Backend', 'Feature'], created: 9, started: 8, submitted: [2.5], reviewed: 1.2, deadline: -24,
    subs: ['Mẫu phiếu hẹn', 'API tạo file PDF', 'Nút tải phiếu ở trang lịch hẹn'], revisionPending: 'Phiếu hẹn còn thiếu mã lịch hẹn và giờ khám, bạn bổ sung giúp nhé.' },
  { key: 'schedule', title: 'Trang quản lý lịch làm việc của bác sĩ', status: 'IN_PROGRESS', priority: 'HIGH', hours: 18, labels: ['Frontend', 'Feature'], created: 6, started: 4, deadline: -30,
    subs: ['Lịch tuần theo bác sĩ', 'Thêm / sửa ca làm việc', 'Khóa khung giờ đã có lịch hẹn', 'Kiểm tra trên điện thoại'], leadComment: 'Dùng chung component lịch với màn hình đặt lịch để đồng bộ giao diện nhé.' },
  { key: 'chart', title: 'Biểu đồ thống kê lượt đặt lịch theo chuyên khoa', status: 'TODO', priority: 'MEDIUM', hours: 12, labels: ['Frontend'], created: 2, deadline: -38, subs: [] },
  { key: 'docs', title: 'Viết tài liệu triển khai (README, Docker Compose)', status: 'TODO', priority: 'LOW', hours: 6, labels: ['Documentation'], created: 1.5, deadline: -48, subs: [] },
];

async function prepareDev1(ctx) {
  const { dev1, admin, employer, fpt } = ctx;
  const pid = dev1.profile_id;
  const cvUrl = `/uploads/cvs/${DEV1_CV}`;
  const cvPath = path.join(__dirname, '..', 'uploads', 'cvs', DEV1_CV);
  if (!fs.existsSync(cvPath)) throw new Error(`Thiếu file CV mẫu ${cvPath}`);

  // Hồ sơ, CV: thay dữ liệu lấy từ CV thật của người khác bằng nhân vật hư cấu
  await exec(`UPDATE candidate_profiles SET professional_title = :professional_title, introduction = :introduction, phone = :phone, address = :address,
      portfolio_url = NULL, cv_url = :cvUrl, cv_name = :cvName, updated_at = :now WHERE id = :pid`, { ...DEV1_PROFILE, cvUrl, cvName: 'CV Fullstack Developer - Nguyễn Văn Dev', now: ago(0.2), pid });
  const removedCvs = await exec(`DELETE FROM candidate_cvs WHERE candidate_profile_id = :pid AND file_url ILIKE '%khiem%'`, { pid });
  await exec('DELETE FROM candidate_cvs WHERE id = :cvId', { cvId: id('cv', 'dev1') });
  await exec('UPDATE candidate_cvs SET is_default = false WHERE candidate_profile_id = :pid', { pid });
  await insert('candidate_cvs', [{ id: id('cv', 'dev1'), candidate_profile_id: pid, name: 'CV Fullstack Developer', file_url: cvUrl, file_name: 'CV_NguyenVanDev_Fullstack.pdf',
    file_size: fs.statSync(cvPath).size, is_default: true, created_at: ago(40), updated_at: ago(40) }]);

  // Kỹ năng (giữ kỹ năng có được từ dự án đã làm trên DevHub)
  await exec(`DELETE FROM candidate_skills WHERE candidate_profile_id = :pid AND source <> 'PROJECT'`, { pid });
  const sids = await skillIds(DEV1_SKILLS.map((s) => s[0]));
  for (const [i, [, level, years]] of DEV1_SKILLS.entries()) {
    if (!sids[i]) continue;
    await exec(`INSERT INTO candidate_skills (candidate_profile_id, skill_id, level, years_of_experience, source) VALUES (:pid, :sid, :level, :years, 'MANUAL') ON CONFLICT DO NOTHING`,
      { pid, sid: sids[i], level, years });
  }

  // Kinh nghiệm
  await exec('DELETE FROM experiences WHERE candidate_profile_id = :pid AND parent_id IS NOT NULL', { pid });
  await exec('DELETE FROM experiences WHERE candidate_profile_id = :pid', { pid });
  await insert('experiences', DEV1_EXPERIENCES.map((e) => ({
    id: id('exp', 'dev1', e.key), candidate_profile_id: pid, parent_id: e.parent ? id('exp', 'dev1', e.parent) : null, type: e.type, job_title: e.job_title,
    company_name: e.company_name, start_date: e.start_date, end_date: e.end_date, description: e.description, tasks: e.tasks, technologies: e.technologies,
    link_url: null, created_at: ago(40), updated_at: ago(40),
  })), { json: ['tasks', 'technologies'] });
  note(`dev1: hồ sơ, CV mẫu, ${sids.length} kỹ năng, ${DEV1_EXPERIENCES.length} kinh nghiệm (nhân vật hư cấu)${removedCvs ? '; đã gỡ CV cũ lấy từ người khác' : ''}`);

  // ── Đơn ứng tuyển việc làm: chờ duyệt, đã xem, mời phỏng vấn, chưa phù hợp ──
  const fptJob = (title) => one('SELECT id, title, posted_at FROM job_posts WHERE company_id = :co AND title = :t', { co: fpt.id, t: title });
  const dev1App = (jobId) => one('SELECT id, applied_at FROM applications WHERE candidate_profile_id = :pid AND job_post_id = :job', { pid, job: jobId });
  const apps = [];
  // FPT Fullstack (tin mới): vừa nộp
  const fullstack = await fptJob('Fullstack Developer (Node.js/React)');
  const appliedFs = ago(0.3);
  await insertApplication({ appId: id('app', 'dev1', 'fpt-fullstack'), profileId: pid, jobId: fullstack.id, cvUrl, status: 'PENDING', applied: appliedFs,
    cover: 'Em có hơn 1 năm làm Node.js và React qua thực tập và dự án freelance, hiện đang làm vị trí Fullstack trong dự án đặt lịch khám trên DevHub. Mong được trao đổi thêm với anh/chị.' });
  apps.push('chờ duyệt');
  addNotif(dev1.id, 'APPLICATION_SUBMITTED', 'Đã nộp hồ sơ ứng tuyển', `Hồ sơ của bạn cho vị trí "${fullstack.title}" tại ${fpt.name} đã được gửi. Bạn sẽ nhận thông báo khi nhà tuyển dụng cập nhật trạng thái.`, '/candidate/applications', appliedFs, true);
  addNotif(employer.id, 'APPLICATION_SUBMITTED', 'Có hồ sơ ứng tuyển mới', `${dev1.full_name} vừa nộp hồ sơ vào vị trí "${fullstack.title}".`, `/employer/jobs/${fullstack.id}?tab=applications`, appliedFs, false);
  addLog(dev1, 'CANDIDATE', 'APPLICATION_SUBMITTED', 'application', id('app', 'dev1', 'fpt-fullstack'), fullstack.title, `Đã nộp đơn ứng tuyển cho vị trí "${fullstack.title}"`, appliedFs);

  // FPT Backend Node.js: nhà tuyển dụng đã xem (để demo bước mời phỏng vấn)
  const backend = await fptJob(BACKEND_JOB.title);
  if (backend) {
    const existing = await dev1App(backend.id);
    const appId = existing?.id || id('app', 'dev1', 'fpt-backend');
    const posted = new Date(backend.posted_at);
    const applied = new Date(posted.getTime() + Math.max(NOW - posted - 4 * MS_DAY, MS_HOUR) * 0.2);
    if (existing) {
      await exec('DELETE FROM application_status_history WHERE application_id = :appId', { appId });
      await exec('DELETE FROM applications WHERE id = :appId', { appId });
    }
    const changed = await insertApplication({ appId, profileId: pid, jobId: backend.id, cvUrl, status: 'VIEWED', applied, cover: COVER_LETTERS[0] });
    apps.push('đã xem');
    addNotif(dev1.id, 'APPLICATION_STATUS', 'Hồ sơ của bạn đã được xem', `${fpt.name} đã xem hồ sơ ứng tuyển vị trí "${backend.title}" của bạn.`, '/candidate/applications', changed, false, { application_id: appId, status: 'VIEWED' });
  }

  // FPT Senior React (đã đóng): chưa phù hợp
  const senior = await one(`SELECT j.id, j.title, a.id AS app_id, a.applied_at FROM job_posts j JOIN applications a ON a.job_post_id = j.id AND a.candidate_profile_id = :pid
    WHERE j.company_id = :co AND j.status = 'CLOSED' ORDER BY a.applied_at LIMIT 1`, { pid, co: fpt.id });
  if (senior) {
    const applied = new Date(senior.applied_at);
    await exec('DELETE FROM application_status_history WHERE application_id = :id', { id: senior.app_id });
    await exec(`UPDATE applications SET status = 'REJECTED', updated_at = :t WHERE id = :id`, { id: senior.app_id, t: new Date(applied.getTime() + 6 * MS_DAY) });
    await insert('application_status_history', [
      { id: id('hist', senior.app_id, 0), application_id: senior.app_id, status: 'PENDING', note: HISTORY_NOTES.PENDING, changed_at: applied },
      { id: id('hist', senior.app_id, 1), application_id: senior.app_id, status: 'VIEWED', note: null, changed_at: new Date(applied.getTime() + 2 * MS_DAY) },
      { id: id('hist', senior.app_id, 2), application_id: senior.app_id, status: 'REJECTED', note: 'Vị trí cần ứng viên từ 4 năm kinh nghiệm React. Chúng tôi sẽ lưu hồ sơ của bạn cho các vị trí phù hợp hơn.', changed_at: new Date(applied.getTime() + 6 * MS_DAY) },
    ]);
    apps.push('chưa phù hợp');
  }

  // Một tin của doanh nghiệp khác hợp kỹ năng nhất: đã được xem
  const others = await select(`SELECT j.id, j.title, j.posted_at, c.name AS company,
      (SELECT count(*) FROM job_post_skills js JOIN candidate_skills cs ON cs.skill_id = js.skill_id AND cs.candidate_profile_id = :pid WHERE js.job_post_id = j.id)::int AS overlap
    FROM job_posts j JOIN companies c ON c.id = j.company_id
    WHERE j.status = 'OPEN' AND j.company_id <> :co AND c.verification_status = 'VERIFIED'
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_post_id = j.id AND a.candidate_profile_id = :pid)
    ORDER BY overlap DESC, j.posted_at DESC LIMIT 3`, { pid, co: fpt.id });
  if (others[0]) {
    const o = others[0];
    const posted = new Date(o.posted_at);
    const applied = new Date(posted.getTime() + Math.max(NOW - posted - 2 * MS_DAY, MS_HOUR) * 0.4);
    const appId = id('app', 'dev1', 'other');
    const changed = await insertApplication({ appId, profileId: pid, jobId: o.id, cvUrl, status: 'VIEWED', applied, cover: COVER_LETTERS[2] });
    apps.push('đã xem');
    addNotif(dev1.id, 'APPLICATION_STATUS', 'Hồ sơ của bạn đã được xem', `${o.company} đã xem hồ sơ ứng tuyển vị trí "${o.title}" của bạn.`, '/candidate/applications', changed, true, { application_id: appId, status: 'VIEWED' });
  }
  // Việc đã lưu: tin thứ hai hợp kỹ năng, vị trí còn lại của dự án đang tuyển
  if (others[1]) await exec('INSERT INTO saved_jobs (id, candidate_profile_id, job_post_id, created_at) VALUES (:id, :pid, :job, :at) ON CONFLICT DO NOTHING', { id: id('saved-job', 0), pid, job: others[1].id, at: ago(1.1) });

  // ── Dự án đang tuyển: dev1 chưa ứng tuyển (đơn cũ đã xóa ở bước dọn), chỉ lưu sẵn một vị trí để demo nộp đơn ──
  if (ctx.recruit) {
    const savedJob = await one('SELECT id, title FROM project_jobs WHERE project_id = :p AND title = :t', { p: ctx.recruit.id, t: DEV1_SAVED_PROJECT_JOB });
    if (savedJob) {
      await exec('INSERT INTO saved_jobs (id, candidate_profile_id, project_job_id, created_at) VALUES (:id, :pid, :job, :at) ON CONFLICT DO NOTHING', { id: id('saved-job', 1), pid, job: savedJob.id, at: ago(5) });
      note(`dev1 chưa ứng tuyển dự án "${RECRUITING_PROJECT}", đã lưu vị trí "${savedJob.title}" để demo nộp đơn`);
    }
  }
  note(`dev1: đơn ứng tuyển việc làm ở các trạng thái ${apps.join(', ')}`);

  // ── Dự án đang triển khai: dev1 là thành viên, có task ở mọi cột ──
  if (!ctx.work) return note(`Không thấy dự án đang triển khai "${WORK_PROJECT}", bỏ qua phần workspace của dev1`);
  const ws = ctx.work.ws_id;
  const { start_date: startDate } = await one('SELECT start_date FROM projects WHERE id = :p', { p: ctx.work.id });
  const joinedAgo = Math.min(33, Math.max(2, (NOW - new Date(`${startDate}T00:00:00+07:00`)) / MS_DAY - 8));
  const joined = ago(joinedAgo);
  const pjobId = id('pjob', 'kham-fullstack');
  await insert('project_jobs', [{
    id: pjobId, project_id: ctx.work.id, title: 'Fullstack Developer (Dự án đặt lịch khám)',
    description: `Tham gia dự án "${WORK_PROJECT}" với vai trò Fullstack Developer.\n\nCông việc chính:\n- Phát triển các màn hình cho bệnh nhân và bác sĩ bằng React\n- Viết API Node.js bổ trợ cho các màn hình được giao\n- Nộp sản phẩm qua pull request, cập nhật tiến độ trên bảng công việc`,
    budget: 16000000, quantity: 1, deadline: endOfDayVN(ago(joinedAgo + 5)), status: 'CLOSED',
    requirements: '- Từ 1 năm kinh nghiệm React và Node.js\n- Biết làm việc với REST API và PostgreSQL\n- Dành tối thiểu 20 giờ mỗi tuần cho dự án',
    benefits: '- Thù lao 16.000.000đ cho toàn bộ dự án\n- Làm việc từ xa, giờ giấc linh hoạt\n- Được đánh giá năng lực sau dự án, ghi nhận vào hồ sơ DevHub',
    experience: 'Y1_2', created_at: ago(joinedAgo + 14), updated_at: ago(joinedAgo + 5),
  }]);
  await insert('project_job_skills', (await skillIds(['Node.js', 'React', 'PostgreSQL', 'REST API'])).map((s) => ({ project_job_id: pjobId, skill_id: s })));
  const interviewAt = vnAt(ago(joinedAgo + 4), 9, 0);
  await insert('project_applications', [{
    id: id('papp', 'dev1', 'kham'), project_job_id: pjobId, candidate_profile_id: pid, cover_letter: COVER_LETTERS[0], cv_url: cvUrl, status: 'ACCEPTED',
    interview_time: interviewAt, meet_url: ctx.interviewer?.default_meet_url || null, interview_note: 'Phỏng vấn kỹ thuật 45 phút: trao đổi kinh nghiệm và làm bài tập ngắn.',
    applied_at: ago(joinedAgo + 8), updated_at: ago(joinedAgo + 3), interviewer_id: ctx.interviewer?.id || null, interview_duration: 45, interviewer_name: ctx.interviewer?.name || null,
    interview_response: 'CONFIRMED', interview_responded_at: ago(joinedAgo + 6), interview_result: 'PASS', interview_score: 8.2,
    interview_criteria_scores: JSON.stringify({ technical: 8.5, problem_solving: 8, experience: 7.5, communication: 8.5, culture_fit: 8.5 }),
    interview_feedback: 'Nắm chắc React và Node.js, trình bày rõ ràng cách làm bài tập. Cần thêm kinh nghiệm tối ưu truy vấn.', interview_evaluated_at: ago(joinedAgo + 3),
    interview_reminder_sent_at: ago(joinedAgo + 4),
  }]);
  const existingMember = await one('SELECT id FROM workspace_members WHERE workspace_id = :ws AND candidate_profile_id = :pid', { ws, pid });
  const wmId = existingMember?.id || id('wm', 'dev1-kham');
  if (existingMember) await exec(`UPDATE workspace_members SET project_job_id = :pj, role = 'MEMBER', status = 'ACTIVE', joined_at = :joined WHERE id = :id`, { pj: pjobId, joined, id: wmId });
  else await insert('workspace_members', [{ id: wmId, workspace_id: ws, candidate_profile_id: pid, project_job_id: pjobId, role: 'MEMBER', joined_at: joined, status: 'ACTIVE' }]);
  addNotif(dev1.id, 'MEMBER_ADDED', 'Bạn được thêm vào workspace', `Bạn đã được thêm vào dự án "${WORK_PROJECT}".`, `/candidate/workspaces/${ws}`, joined, true, { workspace_id: ws });
  addLog(admin, 'ADMIN', 'WORKSPACE_MEMBER_ADDED', 'workspace_member', wmId, dev1.full_name, `Đã thêm ${dev1.full_name} vào workspace`, joined, { workspace_id: ws, project_id: ctx.work.id });

  const lead = await one(`SELECT wm.id, u.id AS user_id, u.full_name FROM workspace_members wm JOIN candidate_profiles cp ON cp.id = wm.candidate_profile_id JOIN users u ON u.id = cp.user_id
    WHERE wm.workspace_id = :ws AND wm.role = 'LEAD' AND wm.status = 'ACTIVE' LIMIT 1`, { ws });
  const positions = Object.fromEntries((await select('SELECT status, max(position) AS p FROM tasks WHERE workspace_id = :ws GROUP BY status', { ws })).map((r) => [r.status, Number(r.p) + 1]));
  const rows = { tasks: [], assignees: [], subs: [], acts: [], subms: [], comments: [] };
  const at = (daysAgo) => ago(Math.min(daysAgo, joinedAgo - 0.5));
  const link = (i) => `https://github.com/demo-team/kham/pull/${40 + i}`;
  for (const [i, T] of DEV1_TASKS.entries()) {
    const tid = id('task', T.key);
    const done = T.status === 'DONE';
    const act = (when, action, who, oldV, newV, d) => rows.acts.push({ id: id('act', tid, rows.acts.length), task_id: tid, workspace_member_id: who, action, old_value: oldV, new_value: newV, description: d, created_at: when });
    const lastSubmit = T.submitted ? at(T.submitted[T.submitted.length - 1]) : null;
    const reviewedAt = T.reviewed ? at(T.reviewed) : null;
    const updated = reviewedAt && (!lastSubmit || reviewedAt > lastSubmit) ? reviewedAt : lastSubmit || (T.started ? at(T.started) : at(T.created));
    rows.tasks.push({
      id: tid, workspace_id: ws, title: T.title,
      description: `${T.title}.\n\nTiêu chí hoàn thành:\n- Đúng mô tả và thiết kế đã thống nhất\n- Đã tự kiểm tra trên máy tính và điện thoại\n- Ghi chú bàn giao trong pull request`,
      priority: T.priority, status: T.status, labels: T.labels, deadline: endOfDayVN(ago(T.deadline)), estimated_hours: T.hours, actual_hours: T.actual ?? null,
      completion_rate: 0, position: (positions[T.status] = (positions[T.status] ?? 0) + 1) - 1,
      review_note: done ? T.note : T.revisionPending || null, reviewed_by: null, reviewed_at: reviewedAt,
      review_status: done ? 'APPROVED' : T.revisionPending ? 'REVISION_REQUIRED' : 'PENDING', created_at: at(T.created), updated_at: updated, column_id: null,
    });
    rows.assignees.push({ id: id('ta', tid, wmId), task_id: tid, workspace_member_id: wmId });
    T.subs.forEach((s, si) => rows.subs.push({ id: id('sub', tid, si), task_id: tid, title: `${si + 1}. ${s}`, is_done: done || T.status === 'REVIEW' || (T.status === 'IN_PROGRESS' && si < Math.ceil(T.subs.length / 2)), position: si, created_at: at(T.created), updated_at: at(T.created) }));
    act(at(T.created), 'TASK_CREATED', null, null, null, `Tạo task: ${T.title}`);
    if (T.started) act(at(T.started), 'STATUS_CHANGED', wmId, 'TODO', 'IN_PROGRESS', 'Chuyển trạng thái: Cần làm → Đang làm');
    (T.submitted || []).forEach((s, vi) => {
      const version = vi + 1;
      const isLast = vi === T.submitted.length - 1;
      const reviewState = !isLast ? 'REVISION_REQUIRED' : done ? 'ACCEPTED' : T.revisionPending ? 'REVISION_REQUIRED' : 'PENDING_REVIEW';
      rows.subms.push({ id: id('subm', tid, version), task_id: tid, product_url: link(i), attachment_url: null, note: version > 1 ? 'Em đã sửa theo góp ý, nhờ anh/chị duyệt lại.' : 'Em đã hoàn thành theo mô tả, nhờ anh/chị duyệt giúp.', version, review_status: reviewState, submitted_at: at(s) });
      act(at(s), 'SUBMITTED', wmId, null, String(version), `Nộp sản phẩm lần ${version} và gửi duyệt`);
      if (!isLast) act(new Date(at(s).getTime() + 0.6 * MS_DAY), 'TASK_REVISION', null, null, null, `Yêu cầu chỉnh sửa: ${T.revision}`);
    });
    if (done) {
      act(reviewedAt, 'TASK_APPROVED', null, null, null, `Nghiệm thu: duyệt hoàn thành — "${T.note}"`);
      rows.comments.push({ id: id('cmt', tid, 'admin'), task_id: tid, workspace_member_id: null, user_id: admin.id, content: 'Đã nghiệm thu, cảm ơn bạn.', created_at: reviewedAt, updated_at: reviewedAt });
      addNotif(dev1.id, 'TASK_APPROVED', 'Task được duyệt', `Task "${T.title}" của bạn đã được nghiệm thu.`, `/candidate/workspaces/${ws}`, reviewedAt, true, { workspace_id: ws });
      addLog(admin, 'ADMIN', 'TASK_APPROVED', 'task', tid, T.title, `Nghiệm thu: duyệt hoàn thành — "${T.note}"`, reviewedAt, { workspace_id: ws, project_id: ctx.work.id });
    }
    if (T.revisionPending) {
      act(reviewedAt, 'TASK_REVISION', null, null, null, `Yêu cầu chỉnh sửa: ${T.revisionPending}`);
      addNotif(dev1.id, 'TASK_REVISION', 'Task cần chỉnh sửa', `Admin yêu cầu chỉnh sửa task "${T.title}": ${T.revisionPending}`, `/candidate/workspaces/${ws}`, reviewedAt, false, { workspace_id: ws });
      addLog(admin, 'ADMIN', 'TASK_REVISION_REQUESTED', 'task', tid, T.title, `Yêu cầu chỉnh sửa: ${T.revisionPending}`, reviewedAt, { workspace_id: ws, project_id: ctx.work.id });
    }
    if (T.status === 'REVIEW') {
      addNotif(admin.id, 'TASK_STATUS_CHANGED', 'Task chờ nghiệm thu', `${dev1.full_name} đã nộp "${T.title}" và chờ bạn duyệt.`, `/admin/workspaces/${ws}`, lastSubmit, false, { workspace_id: ws });
      addLog(dev1, 'CANDIDATE', 'TASK_STATUS_CHANGED', 'task', tid, T.title, 'Chuyển trạng thái: Đang làm → Chờ duyệt', lastSubmit, { workspace_id: ws, project_id: ctx.work.id }, 'IN_PROGRESS', 'REVIEW');
    }
    if (T.comment) rows.comments.push({ id: id('cmt', tid, 'dev1'), task_id: tid, workspace_member_id: wmId, user_id: dev1.id, content: T.comment, created_at: lastSubmit, updated_at: lastSubmit });
    if (T.leadComment && lead) rows.comments.push({ id: id('cmt', tid, 'lead'), task_id: tid, workspace_member_id: lead.id, user_id: lead.user_id, content: T.leadComment, created_at: at(T.started - 0.5), updated_at: at(T.started - 0.5) });
    if (T.status === 'TODO' || T.status === 'IN_PROGRESS') addNotif(dev1.id, 'TASK_ASSIGNED', 'Task mới được giao', `Bạn được giao task "${T.title}" trong dự án "${WORK_PROJECT}".`, `/candidate/workspaces/${ws}`, at(T.created), T.created > 1.6, { workspace_id: ws });
  }
  await insert('tasks', rows.tasks, { arrays: ['labels'] });
  await insert('task_assignees', rows.assignees);
  await insert('sub_tasks', rows.subs);
  await insert('task_activities', rows.acts);
  await insert('task_submissions', rows.subms);
  await insert('task_comments', rows.comments);
  await exec(`UPDATE projects SET completion_rate = (SELECT COALESCE(round(100.0 * count(*) FILTER (WHERE status = 'DONE') / NULLIF(count(*), 0)), 0) FROM tasks WHERE workspace_id = :ws AND status <> 'CANCELLED') WHERE id = :p`, { ws, p: ctx.work.id });
  note(`dev1 là thành viên dự án "${WORK_PROJECT}" từ ${dateVN(joined)}, ${DEV1_TASKS.length} task: 2 đã xong, 1 chờ duyệt, 2 đang làm (1 bị yêu cầu sửa), 2 cần làm`);
}

// ═════════════════════════════════════════════ 5. Thông báo ═════════════════════════════════════════════
async function prepareNotifications(ctx) {
  const { admin, employer, dev1 } = ctx;
  // Thanh toán đã nhận của dev1 (dự án đã hoàn thành)
  const pay = await one(`SELECT p.id, p.amount, p.paid_at, p.transaction_code, pr.name FROM payments p JOIN workspace_members wm ON wm.id = p.workspace_member_id
    JOIN workspaces w ON w.id = wm.workspace_id JOIN projects pr ON pr.id = w.project_id WHERE wm.candidate_profile_id = :pid AND p.status = 'PAID' ORDER BY p.paid_at DESC LIMIT 1`, { pid: dev1.profile_id });
  if (pay) addNotif(dev1.id, 'PAYMENT_UPDATE', 'Bạn đã được thanh toán thù lao', `Khoản thanh toán ${money(pay.amount)} của bạn (${pay.name}) đã được chuyển khoản thành công.${pay.transaction_code ? ` Mã giao dịch: ${pay.transaction_code}.` : ''}`, '/candidate/profile?tab=payment', pay.paid_at, true, { payment_id: pay.id, status: 'PAID' });
  // Admin: ứng viên mới của dự án đang tuyển, ca xin dời lịch phỏng vấn
  if (ctx.recruit) {
    for (const a of await select(`SELECT pa.id, pa.applied_at, pa.status, pa.interview_responded_at, pj.title, u.full_name FROM project_applications pa
        JOIN project_jobs pj ON pj.id = pa.project_job_id JOIN candidate_profiles cp ON cp.id = pa.candidate_profile_id JOIN users u ON u.id = cp.user_id
        WHERE pj.project_id = :p AND (pa.status = 'PENDING' OR pa.interview_response = 'RESCHEDULE_REQUESTED')`, { p: ctx.recruit.id })) {
      if (a.status === 'PENDING') addNotif(admin.id, 'PROJECT_APPLICATION', 'Có ứng viên mới ứng tuyển dự án', `${a.full_name} vừa ứng tuyển vị trí "${a.title}".`, '/admin/projects', a.applied_at, false, { project_job_id: a.id });
      else addNotif(admin.id, 'PROJECT_APPLICATION', 'Ứng viên xin dời lịch phỏng vấn', `${a.full_name} xin dời lịch phỏng vấn vị trí "${a.title}".`, '/admin/projects', a.interview_responded_at, false, { project_application_id: a.id });
    }
  }
  // dev1 và FPT: thay toàn bộ thông báo cũ (nhiều thông báo nhắc mốc thời gian đã qua); Admin: giữ thông báo cũ, đánh dấu đã đọc
  await exec('DELETE FROM notifications WHERE user_id IN (:ids)', { ids: [dev1.id, employer.id] });
  await exec('UPDATE notifications SET is_read = true WHERE user_id = :id AND is_read = false', { id: admin.id });
  const now = new Date(NOW.getTime() - 60000);
  const rows = notifs.map((n) => ({ ...n, created_at: n.created_at > now ? now : n.created_at }));
  await insert('notifications', rows, { json: ['metadata'] });
  await insert('activity_logs', logs.map((l) => ({ ...l, created_at: l.created_at > now ? now : l.created_at })), { json: ['metadata'] });
  const count = (uid) => rows.filter((n) => n.user_id === uid);
  note(`Thông báo: dev1 ${count(dev1.id).length} (${count(dev1.id).filter((n) => !n.is_read).length} chưa đọc), FPT ${count(employer.id).length} (${count(employer.id).filter((n) => !n.is_read).length} chưa đọc), Admin thêm ${count(admin.id).length} chưa đọc`);
}

// ═════════════════════════════════════════════ Chạy ═════════════════════════════════════════════
async function main() {
  await sequelize.authenticate();
  const { database, host } = sequelize.config;
  console.log(`Chuẩn bị dữ liệu demo trên DB "${database}" (${host}), mốc thời gian ${NOW.toISOString()}`);
  tx = await sequelize.transaction();
  try {
    const ctx = await loadContext();
    await cleanupPreviousRun(ctx);
    await removeTrialProjects();
    await refreshJobPosts();
    await refreshRecruitingProjects(ctx);
    await cleanupInterviewers(ctx);
    await refreshInProgressProjects();
    await prepareFpt(ctx);
    await renameEmployerAccounts();
    await prepareEntryJobs();
    await prepareDev1(ctx);
    await prepareNotifications(ctx);
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }
  report.forEach((r) => console.log(`- ${r}`));
  console.log('Xong.');
}

main()
  .catch((err) => { console.error('Lỗi:', err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
