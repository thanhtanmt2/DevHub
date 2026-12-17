// Chuẩn bị và theo dõi buổi thực nghiệm với người dùng thật.
//   node scripts/user-test.js tao       <địa chỉ>   tạo tài khoản ND-xx, hai dự án thử, người phỏng vấn, task (chạy lại không tạo trùng)
//   node scripts/user-test.js theo-doi  <địa chỉ>   trong buổi thử: xem ai đã xong tác vụ nào, tự mời phỏng vấn khi có người ứng tuyển Dự án thử A
//   node scripts/user-test.js don-dep   <địa chỉ>   sau khi thử xong: đóng tuyển Dự án thử A và khóa các tài khoản thử
//
// <địa chỉ> mặc định là http://localhost:5000, trang thật là https://devhubvn.up.railway.app
// Mật khẩu Admin được hỏi khi chạy (không hiện ra màn hình, không lưu lại). Có thể đặt sẵn bằng ADMIN_EMAIL, ADMIN_PASSWORD.
// Mọi thao tác đi qua API như người dùng bình thường, không ghi thẳng vào cơ sở dữ liệu.
//
// Kết quả nằm trong reports/thuc-nghiem/ (không đưa vào git vì có mật khẩu của tài khoản thử):
//   tai-khoan.json   tài khoản và mã dữ liệu đã tạo      tin-nhan.md   lời nhắn gửi cho từng người
//   ket-qua.csv      thời điểm hoàn thành từng tác vụ
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');

const [, , command, baseArg] = process.argv;
const BASE = (baseArg || 'http://localhost:5000').replace(/\/+$/, '');
const DIR = path.join(__dirname, '../reports/thuc-nghiem', new URL(BASE).hostname);
const STATE_FILE = path.join(DIR, 'tai-khoan.json');

// ND-00 để nhóm tự chạy thử trước, ND-01 đến ND-05 cho người tham gia
const CODES = ['ND-00', 'ND-01', 'ND-02', 'ND-03', 'ND-04', 'ND-05'];
const DOMAIN = 'demo.devhub.vn'; // tên miền mẫu, máy chủ không gửi thư tới đây
const SAMPLE_LINK = 'https://example.com/san-pham-thu';
const PROJECT_A = 'Dự án thử A';
const PROJECT_B = 'Dự án thử B';
const INTERVIEWER = 'Người phỏng vấn thử nghiệm';
const MEET_URL = 'https://meet.google.com/thu-nghiem';
const DAY = 86400000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Mật khẩu dễ gõ trên điện thoại: bỏ các ký tự dễ nhầm như 0/o, 1/l
const newPassword = () => `thu-${Array.from({ length: 8 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[crypto.randomInt(31)]).join('')}`;

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(question); };
    rl.question(question, (answer) => { rl.close(); if (hidden) console.log(); resolve(answer.trim()); });
  });
}

// Một phiên đăng nhập: tự đăng nhập lại khi token hết hạn (15 phút)
class Session {
  constructor(email, password) { this.email = email; this.password = password; this.token = null; }

  async raw(method, url, body, token) {
    const res = await fetch(`${BASE}/api${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, ...json };
  }

  async login() {
    const r = await this.raw('POST', '/auth/login', { email: this.email, password: this.password });
    if (r.status !== 200) throw Object.assign(new Error(`Đăng nhập ${this.email}: ${r.message || r.status}`), { loginFailed: true });
    let { data } = r;
    if (data.requires_2fa) {
      const code = await ask('Mã xác minh gửi qua email: ');
      const second = await this.raw('POST', '/auth/login/2fa', { challenge: data.challenge, code });
      if (second.status !== 200) throw new Error(second.message);
      data = second.data;
    }
    this.token = data.accessToken;
    return this;
  }

  async call(method, url, body) {
    if (!this.token) await this.login();
    let r = await this.raw(method, url, body, this.token);
    if (r.status === 401) { await this.login(); r = await this.raw(method, url, body, this.token); }
    if (r.status >= 400) throw new Error(`${method} ${url}: ${r.message || r.status}`);
    return r.data;
  }

  get(url) { return this.call('GET', url); }
  post(url, body) { return this.call('POST', url, body); }
  put(url, body) { return this.call('PUT', url, body); }
}

async function adminSession() {
  const email = process.env.ADMIN_EMAIL || (await ask('Email Admin: '));
  const password = process.env.ADMIN_PASSWORD || (await ask('Mật khẩu Admin: ', true));
  return new Session(email, password).login();
}

const loadState = () => (fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : { accounts: {} });
const saveState = (state) => { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2)); };

// ─── tao ─────────────────────────────────────────────────────────────────────

async function ensureAccount(admin, state, code, role) {
  if (!state.accounts[code]) {
    state.accounts[code] = { email: `${code.toLowerCase().replace('-', '')}@${DOMAIN}`, password: newPassword(), role };
    saveState(state); // lưu mật khẩu trước khi tạo, để chạy dở vẫn không mất
  }
  const account = state.accounts[code];
  const find = async () => (await admin.get('/admin/users')).find((u) => u.email === account.email);
  let user = await find();
  if (!user) {
    const r = await new Session().raw('POST', '/auth/register', { email: account.email, password: account.password, full_name: code, role });
    if (r.status >= 400) throw new Error(`Tạo ${code}: ${r.message}`);
    user = await find();
  }
  if (user.status === 'INACTIVE') await admin.put(`/admin/users/${user.id}/activate`);
  if (user.status === 'LOCKED') await admin.put(`/admin/users/${user.id}/toggle-status`);
  account.user_id = user.id;
  saveState(state);
  return new Session(account.email, account.password).login();
}

async function ensureProject(admin, name, description) {
  const found = (await admin.get('/admin/projects')).find((p) => p.name === name);
  if (found) return found.id;
  return (await admin.post('/admin/projects', { name, description, expected_end_date: new Date(Date.now() + 60 * DAY).toISOString().slice(0, 10) })).project.id;
}

async function ensureJob(admin, projectId, fields) {
  const found = (await admin.get(`/admin/projects/${projectId}/jobs`)).find((j) => j.title === fields.title);
  if (!found) return (await admin.post(`/admin/projects/${projectId}/jobs`, fields)).id;
  if (found.status !== 'OPEN') await admin.put(`/admin/project-jobs/${found.id}`, { status: 'OPEN', deadline: fields.deadline });
  return found.id;
}

async function ensureInterviewer(admin) {
  const hours = [];
  for (let h = 8; h < 21; h += 1) hours.push(`${String(h).padStart(2, '0')}:00`, `${String(h).padStart(2, '0')}:30`);
  const availability = { weekly: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, hours])), dates: {} };
  const found = (await admin.get('/admin/interviewers')).find((i) => i.name === INTERVIEWER)
    || (await admin.post('/admin/interviewers', { name: INTERVIEWER, title: 'Nhóm DevHub', email: `phongvan@${DOMAIN}`, default_meet_url: MEET_URL }));
  await admin.put(`/admin/interviewers/${found.id}`, { availability });
  return found.id;
}

async function setup() {
  const admin = await adminSession();
  const state = loadState();
  const deadline = new Date(Date.now() + 30 * DAY).toISOString();
  const skillIds = (await admin.get('/admin/skills')).filter((s) => ['React', 'JavaScript', 'HTML/CSS'].includes(s.name)).map((s) => s.id);

  console.log('1. Dự án thử, vị trí và người phỏng vấn');
  const projectA = await ensureProject(admin, PROJECT_A, 'Dự án dùng cho buổi thử nghiệm người dùng DevHub: làm giao diện trang giới thiệu cho một cửa hàng. Đây không phải tin tuyển dụng thật.');
  const jobA = await ensureJob(admin, projectA, {
    title: 'Lập trình viên Frontend (thử nghiệm)', quantity: 10, budget: 5000000, deadline, skill_ids: skillIds,
    description: 'Vị trí dùng cho buổi thử nghiệm người dùng DevHub, không phải tin tuyển dụng thật.\n- Làm giao diện trang giới thiệu bằng React.',
    requirements: '- Biết HTML, CSS, JavaScript.',
  });
  const projectB = await ensureProject(admin, PROJECT_B, 'Dự án dùng cho buổi thử nghiệm người dùng DevHub: người tham gia nhận một công việc mẫu và nộp sản phẩm. Đây không phải dự án thật.');
  const jobB = await ensureJob(admin, projectB, {
    title: 'Thành viên nhóm thử nghiệm', quantity: 10, budget: 1000000, deadline,
    description: 'Vị trí dùng cho buổi thử nghiệm người dùng DevHub, không phải tin tuyển dụng thật.',
  });
  const workspaceB = (await admin.post(`/admin/projects/${projectB}/workspace`)).id;
  Object.assign(state, { project_a: projectA, job_a: jobA, project_b: projectB, job_b: jobB, workspace_b: workspaceB, interviewer: await ensureInterviewer(admin) });
  saveState(state);

  console.log('2. Tài khoản người tham gia và công việc trong Workspace');
  for (const code of CODES) {
    const person = await ensureAccount(admin, state, code, 'CANDIDATE');
    const profile = await person.get('/candidates/profile');
    const mine = (await person.get('/candidates/project-applications')).find((a) => a.project_job_id === jobB);
    const application = mine || (await person.post(`/project-jobs/${jobB}/apply`, { cover_letter: 'Tham gia buổi thử nghiệm' }));
    if (application.status !== 'ACCEPTED') await admin.put(`/admin/project-applications/${application.id}/status`, { status: 'ACCEPTED' });

    const title = `Nộp sản phẩm mẫu (${code})`;
    let task = (await person.get('/candidates/my-tasks')).find((t) => t.title === title);
    if (!task) {
      const member = (await admin.get(`/workspaces/${workspaceB}`)).WorkspaceMembers.find((m) => m.candidate_profile_id === profile.id);
      task = await admin.post(`/tasks/workspace/${workspaceB}`, {
        title, assignee_ids: [member.id], priority: 'MEDIUM',
        description: `Đây là công việc mẫu để thử chức năng nộp sản phẩm, bạn không phải làm gì thêm.\nLink sản phẩm để nộp: ${SAMPLE_LINK}`,
      });
      await admin.put(`/tasks/${task.id}`, { status: 'IN_PROGRESS' }); // chỉ task "Đang làm" mới nộp sản phẩm được
    }
    state.accounts[code].task_id = task.id;
    saveState(state);
    console.log(`   ${code}: xong`);
  }
  // Dự án B chỉ để làm tác vụ nộp sản phẩm: đóng tuyển để người tham gia không ứng tuyển nhầm
  await admin.put(`/admin/project-jobs/${jobB}`, { status: 'CLOSED' });

  console.log('3. Tài khoản nhà tuyển dụng (công ty đã xác minh)');
  const employer = await ensureAccount(admin, state, 'NTD-01', 'EMPLOYER');
  const company = (await employer.get('/employer/company').catch(() => null))
    || (await employer.post('/employer/company', { name: 'Công ty Thử nghiệm DevHub', tax_code: '0000000001', address: 'TP. Hồ Chí Minh', description: 'Công ty mẫu dùng cho buổi thử nghiệm người dùng.' }));
  if (company.verification_status !== 'VERIFIED') await admin.put(`/admin/companies/${company.id}/verify`, { verification_status: 'VERIFIED' });

  writeMessages(state);
  console.log(`\nĐã chuẩn bị xong trên ${BASE}.\nTài khoản và lời nhắn: ${DIR}`);
}

function writeMessages(state) {
  const blocks = CODES.map((code) => {
    const a = state.accounts[code];
    return `## ${code}${code === 'ND-00' ? ' (nhóm tự chạy thử trước)' : ''}

Chào bạn, cảm ơn bạn đã nhận lời dùng thử website DevHub.

- Địa chỉ: ${BASE}
- Email đăng nhập: ${a.email}
- Mật khẩu: ${a.password}

Bạn dùng tệp CV mẫu mình gửi kèm, không cần dùng CV thật. Mọi dự án và công việc trong buổi thử đều là dữ liệu mẫu. Bạn cứ dùng tự nhiên, chỗ nào khó hiểu thì nói ra giúp mình, đó là lỗi của website chứ không phải của bạn.
`;
  });
  const ntd = state.accounts['NTD-01'];
  fs.writeFileSync(path.join(DIR, 'tin-nhan.md'), `# Lời nhắn gửi người tham gia (gửi riêng từng người)\n\n${blocks.join('\n')}\n## NTD-01 (vai nhà tuyển dụng)\n\n- Địa chỉ: ${BASE}\n- Email đăng nhập: ${ntd.email}\n- Mật khẩu: ${ntd.password}\n`);
}

// ─── theo-doi ────────────────────────────────────────────────────────────────

// Tác vụ nào đã xong, xét theo đúng cột "Hoàn thành khi" của kịch bản
async function progress(person, state, account) {
  const [cvs, skills, experiences, saved, applications, tasks] = await Promise.all([
    '/candidates/cvs', '/candidates/skills', '/candidates/experiences', '/candidates/saved-jobs', '/candidates/project-applications', '/candidates/my-tasks',
  ].map((u) => person.get(u)));
  const a = applications.find((x) => x.project_job_id === state.job_a);
  return {
    application: a,
    done: {
      T1: cvs.length > 0 && skills.length > 0 && experiences.length > 0,
      T2: saved.some((s) => s.type === 'JOB'),
      T3: !!a,
      T4: !!a?.interview_time && a.interview_response === 'CONFIRMED',
      T5: ['REVIEW', 'DONE'].includes(tasks.find((t) => t.id === account.task_id)?.status),
    },
  };
}

async function watch() {
  const state = loadState();
  if (!state.job_a) throw new Error('Chưa có dữ liệu, hãy chạy lệnh "tao" trước');
  const admin = await adminSession();
  const people = CODES.map((code) => ({ code, account: state.accounts[code], session: new Session(state.accounts[code].email, state.accounts[code].password) }));
  const csv = path.join(DIR, 'ket-qua.csv');
  if (!fs.existsSync(csv)) fs.writeFileSync(csv, '﻿Mã,Tác vụ,Hoàn thành lúc\n');
  state.done = state.done || {};
  const clock = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });

  console.log('Đang theo dõi, cập nhật mỗi 10 giây. Nhấn Ctrl+C để dừng.\n');
  for (;;) {
    for (const p of people) {
      if (p.skipped) continue;
      try {
        const { application, done } = await progress(p.session, state, p.account);
        const before = (state.done[p.code] = state.done[p.code] || {});
        for (const [task, ok] of Object.entries(done)) {
          if (!ok || before[task]) continue;
          before[task] = clock();
          fs.appendFileSync(csv, `${p.code},${task},${before[task]}\n`);
          saveState(state);
          console.log(`${before[task]}  ${p.code} xong ${task}   (${Object.keys(before).sort().join(' ')})`);
        }
        if (application && ['PENDING', 'REVIEWING'].includes(application.status)) {
          await admin.post(`/admin/project-applications/${application.id}/schedule-interview`, {
            interviewer_id: state.interviewer, meet_url: MEET_URL, interview_duration: 30, allow_self_schedule: true,
            interview_note: 'Đây là lịch phỏng vấn mẫu, bạn chỉ cần chọn một khung giờ.',
          });
          console.log(`${clock()}  ${p.code} đã được mời phỏng vấn, có thể làm T4`);
        }
      } catch (err) {
        // Không thử đăng nhập lại: sai nhiều lần thì máy chủ chặn đăng nhập của cả mạng Wi-Fi, gồm cả người tham gia
        p.skipped = !!err.loginFailed;
        console.log(`${clock()}  ${p.code}: ${err.message}${p.skipped ? ' (ngừng theo dõi người này)' : ''}`);
      }
    }
    if (process.env.MOT_LAN) return; // chỉ kiểm tra một lượt rồi dừng
    await sleep(10000);
  }
}

// ─── don-dep ─────────────────────────────────────────────────────────────────

async function cleanup() {
  const state = loadState();
  const admin = await adminSession();
  if (state.job_a) await admin.put(`/admin/project-jobs/${state.job_a}`, { status: 'CLOSED' });
  const users = await admin.get('/admin/users');
  for (const [code, a] of Object.entries(state.accounts)) {
    const user = users.find((u) => u.id === a.user_id);
    if (user?.status === 'ACTIVE') await admin.put(`/admin/users/${user.id}/toggle-status`);
    console.log(`${code}: đã khóa`);
  }
  console.log('Đã đóng tuyển Dự án thử A và khóa các tài khoản thử. Dữ liệu vẫn còn để làm minh chứng.');
}

const commands = { tao: setup, 'theo-doi': watch, 'don-dep': cleanup };
if (!commands[command]) {
  console.log('Cách dùng: node scripts/user-test.js <tao | theo-doi | don-dep> [địa chỉ]');
  process.exit(1);
}
commands[command]().then(() => process.exit(0)).catch((err) => { console.error(`\nDừng lại: ${err.message}`); process.exit(1); });
