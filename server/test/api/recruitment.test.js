// Tuyển dụng: tin của doanh nghiệp đối tác và vị trí trong dự án nội bộ
const sendEmail = require('../../src/utils/sendEmail');
const { db, api, vnTime, uid, createAdmin, createCandidate, createEmployer, createProject, createApplication, addMember } = require('../helpers/factory');

const GHOST = '00000000-0000-4000-8000-000000000000';
let admin;
beforeAll(async () => { admin = await createAdmin(); });

const jobBody = (extra = {}) => ({
  title: `Lập trình viên ${uid()}`, description: 'Phát triển web', requirements: 'Biết React', benefits: 'Lương tháng 13',
  work_type: 'FULL_TIME', location: 'TP. Hồ Chí Minh', work_address: 'Quận 9', working_time: 'Thứ 2 – Thứ 6', experience: 'Y1_2', position_level: 'JUNIOR',
  salary_min: 10000000, salary_max: 15000000, quantity: 2, deadline: vnTime(30, '09:00').toISOString(), ...extra,
});
const openJob = (company, attrs = {}) => db.JobPost.create({
  ...jobBody(), created_by_user_id: company.user_id, company_id: company.id, post_type: 'PARTNER', status: 'OPEN',
  posted_at: new Date(), approved_at: new Date(), ...attrs,
});

describe('Ứng tuyển vị trí dự án', () => {
  const apply = (c, job) => api(c.token).post(`/api/project-jobs/${job.id}/apply`, { cover_letter: 'Xin chào' });

  test('nộp được một lần, nộp lại → 409', async () => {
    const { job } = await createProject();
    const c = await createCandidate();
    expect((await apply(c, job)).status).toBe(201);
    expect((await apply(c, job)).status).toBe(409);
    expect((await api(c.token).get('/api/candidates/project-applications')).body.data).toHaveLength(1);
  });

  test('vị trí đã đóng hoặc hết hạn → 400', async () => {
    const c = await createCandidate();
    const closed = await createProject({ jobAttrs: { status: 'CLOSED' } });
    const expired = await createProject({ jobAttrs: { deadline: vnTime(-2, '09:00') } });
    expect((await apply(c, closed.job)).status).toBe(400);
    expect((await apply(c, expired.job)).status).toBe(400);
  });

  test('chưa đăng nhập → 401, không phải ứng viên → 403', async () => {
    const { job } = await createProject();
    expect((await api().post(`/api/project-jobs/${job.id}/apply`, {})).status).toBe(401);
    expect((await apply(admin, job)).status).toBe(403);
  });
});

describe('Nhận ứng viên vào dự án', () => {
  const setStatus = (application, status) => api(admin.token).put(`/api/admin/project-applications/${application.id}/status`, { status });
  const memberships = (workspace, c) => db.WorkspaceMember.findAll({ where: { workspace_id: workspace.id, candidate_profile_id: c.profile.id } });

  test('trúng tuyển thì tự vào Workspace với đúng vị trí, vai trò Thành viên', async () => {
    const { workspace, job } = await createProject();
    const c = await createCandidate();
    const application = await createApplication(job, c.profile);
    expect((await setStatus(application, 'ACCEPTED')).status).toBe(200);
    const rows = await memberships(workspace, c);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'ACTIVE', role: 'MEMBER', project_job_id: job.id });
    expect((await api(c.token).get(`/api/workspaces/${workspace.id}`)).status).toBe(200);
  });

  test('bị từ chối thì không vào Workspace', async () => {
    const { workspace, job } = await createProject();
    const c = await createCandidate();
    expect((await setStatus(await createApplication(job, c.profile), 'REJECTED')).status).toBe(200);
    expect(await memberships(workspace, c)).toHaveLength(0);
  });

  test('từng bị xóa khỏi dự án, trúng tuyển lại thì kích hoạt lại chứ không tạo dòng thứ hai', async () => {
    const { workspace, job } = await createProject();
    const c = await createCandidate();
    const { member } = await addMember(workspace, job, { candidate: c });
    await member.update({ status: 'REMOVED' });
    await setStatus(await createApplication(job, c.profile), 'ACCEPTED');
    const rows = await memberships(workspace, c);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('ACTIVE');
  });

  test('đã trúng tuyển thì không đổi trạng thái được nữa', async () => {
    const { job } = await createProject();
    const application = await createApplication(job, (await createCandidate()).profile);
    await setStatus(application, 'ACCEPTED');
    expect((await setStatus(application, 'REJECTED')).status).toBe(400);
  });

  test('dự án đã kết thúc thì không nhận thêm người', async () => {
    const { job, workspace } = await createProject({ status: 'COMPLETED' });
    const c = await createCandidate();
    expect((await setStatus(await createApplication(job, c.profile), 'ACCEPTED')).status).toBe(400);
    expect(await memberships(workspace, c)).toHaveLength(0);
  });
});

describe('Admin quản lý dự án và vị trí', () => {
  test('tạo dự án kèm Workspace; ngày kết thúc trước hôm nay → 400', async () => {
    const http = api(admin.token);
    const res = await http.post('/api/admin/projects', { name: `Dự án ${uid()}`, expected_end_date: vnTime(60, '09:00').toISOString().slice(0, 10) });
    expect(res.status).toBe(201);
    const { project, workspace } = res.body.data;
    expect(workspace.project_id).toBe(project.id);
    expect((await http.post('/api/admin/projects', { name: 'X', expected_end_date: '2020-01-01' })).status).toBe(400);
    expect((await http.post(`/api/admin/projects/${project.id}/workspace`)).body.existed).toBe(true);
    expect((await http.get('/api/admin/projects')).status).toBe(200);
    expect((await http.get(`/api/admin/projects/${project.id}`)).status).toBe(200);
    expect((await http.get(`/api/admin/projects/${GHOST}`)).status).toBe(404);
  });

  test.each([[undefined, 400], [999, 400], [1000, 201]])('thù lao vị trí %p → %i (tối thiểu 1.000đ)', async (budget, expected) => {
    const { project } = await createProject();
    const res = await api(admin.token).post(`/api/admin/projects/${project.id}/jobs`, { title: 'Vị trí mới', budget });
    expect(res.status).toBe(expected);
  });

  test('sửa vị trí, xem danh sách vị trí kèm hồ sơ', async () => {
    const { project, job } = await createProject();
    await createApplication(job, (await createCandidate()).profile);
    const http = api(admin.token);
    expect((await http.put(`/api/admin/project-jobs/${job.id}`, { title: 'Tên mới', deadline: vnTime(-1, '09:00') })).status).toBe(400);
    expect((await http.put(`/api/admin/project-jobs/${job.id}`, { title: 'Tên mới' })).status).toBe(200);
    const list = await http.get(`/api/admin/projects/${project.id}/jobs`);
    expect(list.status).toBe(200);
    expect(list.body.data[0].title).toBe('Tên mới');
  });

  test('danh sách vị trí công khai chỉ hiện vị trí đang tuyển', async () => {
    const open = await createProject();
    const closed = await createProject({ jobAttrs: { status: 'CLOSED' } });
    const res = await api().get('/api/project-jobs?limit=100');
    const ids = res.body.data.map((j) => j.id);
    expect(ids).toContain(open.job.id);
    expect(ids).not.toContain(closed.job.id);
    expect((await api().get(`/api/project-jobs/${open.job.id}`)).status).toBe(200);
    expect((await api().get(`/api/project-jobs/${GHOST}`)).status).toBe(404);
  });

  test('tìm vị trí theo tên dự án, kể cả khi xếp theo đề xuất AI', async () => {
    const { project, job } = await createProject();
    await createProject();
    const candidate = await createCandidate();
    const search = (http, keyword, extra = '') => http.get(`/api/project-jobs?keyword=${encodeURIComponent(keyword)}${extra}`);

    for (const res of [await search(api(), project.name.toLowerCase()), await search(api(candidate.token), project.name, '&sort=ai_match')]) {
      expect(res.status).toBe(200);
      expect(res.body.data.map((j) => j.id)).toEqual([job.id]);
    }
    const quoted = await search(api(), "không có ' dự án này");
    expect(quoted.status).toBe(200);
    expect(quoted.body.data).toEqual([]);
  });
});

describe('Doanh nghiệp đăng tin', () => {
  test('chưa được xác thực thì không đăng được, nhưng lưu nháp được', async () => {
    const e = await createEmployer({ verified: false });
    expect((await api(e.token).post('/api/employer/jobs', jobBody())).status).toBe(403);
    const draft = await api(e.token).post('/api/employer/jobs', { title: 'Bản nháp', is_draft: true });
    expect(draft.body.data.status).toBe('DRAFT');
  });

  test('đăng tin → chờ duyệt (khách chưa thấy) → Admin duyệt → công khai', async () => {
    const e = await createEmployer();
    const { body, status } = await api(e.token).post('/api/employer/jobs', jobBody());
    expect(status).toBe(201);
    expect(body.data.status).toBe('PENDING_APPROVAL');
    expect((await api().get(`/api/jobs/${body.data.id}`)).status).toBe(404);
    expect((await api(admin.token).put(`/api/admin/jobs/${body.data.id}/approve`)).status).toBe(200);
    expect((await api().get(`/api/jobs/${body.data.id}`)).status).toBe(200);
    expect(await db.Notification.count({ where: { user_id: e.user.id, type: 'JOB_APPROVED' } })).toBe(1);
  });

  test('Admin từ chối thì tin bị ẩn', async () => {
    const e = await createEmployer();
    const { body } = await api(e.token).post('/api/employer/jobs', jobBody());
    expect((await api(admin.token).put(`/api/admin/jobs/${body.data.id}/reject`, { reason: 'Thiếu mô tả' })).status).toBe(200);
    expect((await api().get(`/api/jobs/${body.data.id}`)).status).toBe(404);
  });

  test('dữ liệu sai: lương tối thiểu lớn hơn tối đa, hạn nộp đã qua, thiếu mô tả → 400', async () => {
    const http = api((await createEmployer()).token);
    expect((await http.post('/api/employer/jobs', jobBody({ salary_min: 20000000 }))).status).toBe(400);
    expect((await http.post('/api/employer/jobs', jobBody({ deadline: '2020-01-01' }))).status).toBe(400);
    expect((await http.post('/api/employer/jobs', jobBody({ description: '' }))).status).toBe(400);
  });

  test('sửa, đóng, mở lại, nhân bản, xóa tin của mình; không đụng được tin của công ty khác', async () => {
    const e = await createEmployer();
    const job = await openJob(e.company);
    const http = api(e.token);
    expect((await http.put(`/api/employer/jobs/${job.id}`, jobBody({ title: 'Đổi tên' }))).status).toBe(200);
    expect((await http.put(`/api/employer/jobs/${job.id}/close`)).status).toBe(200);
    expect((await http.put(`/api/employer/jobs/${job.id}/reopen`, { deadline: vnTime(10, '09:00') })).status).toBe(200);
    expect((await http.post(`/api/employer/jobs/${job.id}/duplicate`, {})).status).toBe(201);
    expect((await http.get('/api/employer/jobs')).body.data).toHaveLength(2);
    expect((await http.get(`/api/employer/jobs/${job.id}`)).status).toBe(200);
    const rival = api((await createEmployer()).token);
    expect((await rival.put(`/api/employer/jobs/${job.id}`, jobBody())).status).toBe(404);
    expect((await rival.delete(`/api/employer/jobs/${job.id}`)).status).toBe(404);
    expect((await http.delete(`/api/employer/jobs/${job.id}`)).status).toBe(200);
  });

  test('tìm tin công khai; tham số trang sai không làm lỗi máy chủ', async () => {
    const e = await createEmployer();
    const job = await openJob(e.company, { title: `Kỹ sư Rust ${uid()}`, salary_min: 30000000, salary_max: 40000000 });
    const found = await api().get(`/api/jobs?keyword=${encodeURIComponent(job.title)}`);
    expect(found.body.data.map((j) => j.id)).toEqual([job.id]);
    for (const q of ['page=abc&limit=xyz', 'page=-1', 'limit=100000', 'work_type=FULL_TIME&sort=salary']) {
      expect((await api().get(`/api/jobs?${q}`)).status).toBe(200);
    }
  });
});

describe('Ứng tuyển tin của doanh nghiệp', () => {
  let employer, job;
  beforeAll(async () => { employer = await createEmployer(); job = await openJob(employer.company); });
  const apply = (c, id = job.id) => api(c.token).post('/api/applications', { job_post_id: id, cover_letter: 'Chào anh chị' });

  test('nộp hồ sơ → nhà tuyển dụng thấy → cập nhật trạng thái → ứng viên nhận thông báo', async () => {
    const c = await createCandidate();
    const { body, status } = await apply(c);
    expect(status).toBe(201);
    expect((await apply(c)).status).toBe(409);
    expect((await api(employer.token).get(`/api/employer/jobs/${job.id}/applications`)).status).toBe(200);
    for (const s of ['VIEWED', 'INTERVIEW', 'HIRED']) {
      const res = await api(employer.token).put(`/api/employer/applications/${body.data.id}/status`, { status: s, note: 'Hẹn gặp' });
      expect(res.status).toBe(200);
    }
    expect(await db.ApplicationStatusHistory.count({ where: { application_id: body.data.id } })).toBe(4);
    expect(await db.Notification.count({ where: { user_id: c.user.id, type: 'APPLICATION_STATUS' } })).toBe(3);
    expect((await api(c.token).get(`/api/applications/${body.data.id}`)).status).toBe(200);
    expect((await api(c.token).get('/api/applications/mine')).body.data).toHaveLength(1);
    expect((await api(employer.token).get('/api/employer/applications')).status).toBe(200);
  });

  test('công ty khác không xử lý được hồ sơ này', async () => {
    const { body } = await apply(await createCandidate());
    const rival = await createEmployer();
    expect((await api(rival.token).put(`/api/employer/applications/${body.data.id}/status`, { status: 'HIRED' })).status).toBe(404);
  });

  test('tin đóng hoặc hết hạn thì không nhận hồ sơ', async () => {
    const c = await createCandidate();
    expect((await apply(c, (await openJob(employer.company, { status: 'CLOSED' })).id)).status).toBe(400);
    expect((await apply(c, (await openJob(employer.company, { deadline: vnTime(-2, '09:00') })).id)).status).toBe(400);
    expect((await apply(c, GHOST)).status).toBe(404);
  });

  test('chỉ rút được hồ sơ khi còn chờ xem xét', async () => {
    const c = await createCandidate();
    const first = await apply(c);
    expect((await api(c.token).delete(`/api/applications/${first.body.data.id}`)).status).toBe(200);
    const second = await apply(c);
    await api(employer.token).put(`/api/employer/applications/${second.body.data.id}/status`, { status: 'VIEWED' });
    expect((await api(c.token).delete(`/api/applications/${second.body.data.id}`)).status).toBe(400);
  });
});

describe('Hồ sơ doanh nghiệp', () => {
  test('tạo hồ sơ → xác thực email bằng OTP → Admin duyệt', async () => {
    const e = await createEmployer();
    await e.company.destroy();
    const http = api(e.token);
    const body = { name: `Công ty ${uid()}`, tax_code: uid().slice(0, 13), address: 'Quận 9' };
    expect((await http.post('/api/employer/company', body)).status).toBe(201);
    expect((await http.post('/api/employer/company', body)).status).toBe(409);
    expect((await http.post('/api/employer/company/send-verify-email', { email: 'abc@gmail.com' })).status).toBe(400);
    expect((await http.post('/api/employer/company/send-verify-email', { email: 'hr@congty.test' })).status).toBe(200);
    const otp = sendEmail.mock.calls.at(-1)[0].html.match(/>\s*(\d{6})\s*</)[1];
    expect((await http.post('/api/employer/company/verify-email', { otp: otp === '000000' ? '111111' : '000000' })).status).toBe(400);
    expect((await http.post('/api/employer/company/verify-email', { otp })).status).toBe(200);
    const company = (await http.get('/api/employer/company')).body.data;
    expect((await api(admin.token).put(`/api/admin/companies/${company.id}/verify`, { verification_status: 'VERIFIED' })).status).toBe(200);
    expect((await http.put('/api/employer/company', { description: 'Làm phần mềm' })).status).toBe(200);
    expect((await api(admin.token).get('/api/admin/companies')).status).toBe(200);
  });
});
