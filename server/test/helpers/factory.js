// Tạo nhanh dữ liệu cho bài kiểm thử. Mỗi lần gọi sinh email / tên riêng nên các bài không đụng dữ liệu của nhau.
const bcrypt = require('bcryptjs');
const request = require('supertest');
const app = require('../../src/app');
const db = require('../../src/models');
const { generateAccessToken } = require('../../src/utils/generateToken');

const PASSWORD = 'MatKhau@123';
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4); // ít vòng băm cho nhanh, chỉ dùng khi kiểm thử

let seq = 0;
const uid = () => `${Date.now().toString(36)}${process.pid.toString(36)}${(seq += 1)}`;

async function createUser(role = 'CANDIDATE', attrs = {}) {
  const id = uid();
  const user = await db.User.create({
    email: `${role.toLowerCase()}.${id}@test.local`,
    password_hash: PASSWORD_HASH,
    full_name: `${role} ${id}`,
    email_verified: true,
    status: 'ACTIVE',
    ...attrs,
  });
  await user.addRole(await db.Role.findOne({ where: { name: role } }));
  return { user, token: generateAccessToken(user.id) };
}

const createAdmin = (attrs) => createUser('ADMIN', attrs);

async function createCandidate(attrs = {}, profileAttrs = {}) {
  const account = await createUser('CANDIDATE', attrs);
  const profile = await db.CandidateProfile.create({ user_id: account.user.id, professional_title: 'Lập trình viên', ...profileAttrs });
  return { ...account, profile };
}

async function createEmployer({ verified = true, ...companyAttrs } = {}) {
  const account = await createUser('EMPLOYER');
  const id = uid();
  const company = await db.Company.create({
    user_id: account.user.id,
    name: `Công ty ${id}`,
    tax_code: id,
    address: 'TP. Hồ Chí Minh',
    verification_status: verified ? 'VERIFIED' : 'PENDING',
    ...companyAttrs,
  });
  return { ...account, company };
}

// Dự án + Workspace + một vị trí tuyển dụng
async function createProject({ budget = 5000000, status = 'RECRUITING', jobAttrs = {} } = {}) {
  const id = uid();
  const project = await db.Project.create({ name: `Dự án ${id}`, status, start_date: new Date() });
  const workspace = await db.Workspace.create({ project_id: project.id, name: `WS ${id}`, status: 'ACTIVE' });
  const job = await db.ProjectJob.create({ project_id: project.id, title: `Vị trí ${id}`, budget, quantity: 5, status: 'OPEN', ...jobAttrs });
  return { project, workspace, job };
}

const createApplication = (job, profile, attrs = {}) =>
  db.ProjectApplication.create({ project_job_id: job.id, candidate_profile_id: profile.id, status: 'PENDING', ...attrs });

async function addMember(workspace, job, { role = 'MEMBER', candidate } = {}) {
  const c = candidate || (await createCandidate());
  const member = await db.WorkspaceMember.create({
    workspace_id: workspace.id, candidate_profile_id: c.profile.id, project_job_id: job.id, role, status: 'ACTIVE', joined_at: new Date(),
  });
  return { ...c, member };
}

const createInterviewer = (attrs = {}) => {
  const id = uid();
  return db.Interviewer.create({ name: `Người phỏng vấn ${id}`, email: `pv.${id}@test.local`, share_token: `tok-${id}`, is_active: true, ...attrs });
};

async function createTask(workspace, { assignees = [], ...attrs } = {}) {
  const task = await db.Task.create({ workspace_id: workspace.id, title: `Task ${uid()}`, status: 'TODO', priority: 'MEDIUM', position: 0, ...attrs });
  await db.TaskAssignee.bulkCreate(assignees.map((m) => ({ task_id: task.id, workspace_member_id: m.id })));
  return task;
}

// Một thời điểm trong tương lai theo giờ Việt Nam, vd. vnTime(3, '09:00') = 9 giờ sáng ba ngày nữa
function vnTime(daysAhead, hhmm) {
  const day = new Date(Date.now() + daysAhead * 86400000 + 7 * 3600000).toISOString().slice(0, 10);
  return new Date(`${day}T${hhmm}:00+07:00`);
}
const vnDate = (d) => new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 10);

// Gọi API kèm token: api(token).post('/api/...', body)
const api = (token) => {
  const call = (method) => (url, body) => {
    const r = request(app)[method](url);
    if (token) r.set('Authorization', `Bearer ${token}`);
    return body === undefined ? r : r.send(body);
  };
  return { get: call('get'), post: call('post'), put: call('put'), delete: call('delete') };
};

module.exports = {
  app, db, PASSWORD, uid, api, vnTime, vnDate,
  createUser, createAdmin, createCandidate, createEmployer, createProject, createApplication, addMember, createInterviewer, createTask,
};
