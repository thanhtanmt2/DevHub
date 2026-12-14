const { db, api, vnTime, uid, createAdmin, createCandidate, createEmployer, createProject } = require('../helpers/factory');

describe('Hồ sơ ứng viên', () => {
  let c, http;
  beforeAll(async () => { c = await createCandidate(); http = api(c.token); });

  test('cập nhật hồ sơ; số điện thoại sai → 422', async () => {
    expect((await http.put('/api/candidates/profile', { professional_title: 'Backend', phone: '0912345678' })).status).toBe(200);
    expect((await http.put('/api/candidates/profile', { phone: '12345' })).status).toBe(422);
    expect((await http.get('/api/candidates/profile')).body.data.professional_title).toBe('Backend');
  });

  test('thêm kỹ năng một lần, xóa được', async () => {
    const skill = await db.Skill.create({ name: `Kỹ năng ${uid()}` });
    expect((await http.post('/api/candidates/skills', { skill_id: skill.id })).status).toBe(201);
    expect((await http.post('/api/candidates/skills', { skill_id: skill.id })).status).toBe(409);
    expect((await http.get('/api/candidates/skills')).body.data).toHaveLength(1);
    expect((await http.delete(`/api/candidates/skills/${skill.id}`)).status).toBe(200);
    expect((await http.delete(`/api/candidates/skills/${skill.id}`)).status).toBe(404);
  });

  test('kinh nghiệm: dự án phải thuộc một công ty, ngày kết thúc sau ngày bắt đầu', async () => {
    const url = '/api/candidates/experiences';
    const company = await http.post(url, { type: 'COMPANY', job_title: 'Dev', company_name: 'ABC', start_date: '2024-01-01' });
    expect(company.status).toBe(201);
    const project = { type: 'PROJECT', job_title: 'Dev', company_name: 'Web bán hàng', start_date: '2024-02-01' };
    expect((await http.post(url, project)).status).toBe(400);
    expect((await http.post(url, { ...project, parent_id: company.body.data.id })).status).toBe(201);
    expect((await http.post(url, { job_title: 'Dev', company_name: 'X', start_date: '2024-05-01', end_date: '2024-01-01' })).status).toBe(400);
    expect((await http.put(`${url}/${company.body.data.id}`, { type: 'PERSONAL' })).status).toBe(400); // còn dự án con
    expect((await http.put(`${url}/${company.body.data.id}`, { job_title: 'Senior Dev' })).status).toBe(200);
    expect((await http.get(url)).status).toBe(200);
    expect((await http.delete(`${url}/${company.body.data.id}`)).status).toBe(200);
  });

  test('nhiều CV: chỉ một CV mặc định, đổi được, không xóa được CV của người khác', async () => {
    const url = '/api/candidates/cvs';
    const add = (n) => http.post(url, { name: `CV ${n}`, file_url: `/uploads/cvs/khong-co-${n}.pdf`, file_name: `cv${n}.pdf` });
    const a = await add(1);
    const b = await add(2);
    expect([a.status, b.status]).toEqual([201, 201]);
    const [first, second] = await db.CandidateCv.findAll({ where: { candidate_profile_id: c.profile.id }, order: [['created_at', 'ASC']] });
    expect((await http.put(`${url}/${second.id}/default`)).status).toBe(200);
    const defaults = await db.CandidateCv.findAll({ where: { candidate_profile_id: c.profile.id, is_default: true } });
    expect(defaults.map((x) => x.id)).toEqual([second.id]);
    expect((await http.delete(`${url}/${first.id}`)).status).toBe(200);
    expect((await http.get(url)).body.data).toHaveLength(1);
    expect((await api((await createCandidate()).token).delete(`${url}/${second.id}`)).status).toBe(404);
  });

  test('tài khoản nhận tiền: lưu rồi đọc lại', async () => {
    const url = '/api/candidates/payment-info';
    expect((await http.post(url, { bank_name: 'VCB' })).status).toBe(422);
    const body = { account_holder_name: 'NGUYEN VAN A', bank_name: 'VCB', account_number: '0123456789' };
    expect((await http.post(url, body)).status).toBeLessThan(300);
    expect((await http.get(url)).body.data).toMatchObject(body);
  });

  test('ứng viên mới: hạng Tân binh, các trang dự án và công việc mở được khi chưa có dữ liệu', async () => {
    expect((await http.get('/api/candidates/rank')).body.data).toMatchObject({ points: 0, tier: { key: 'newbie' } });
    for (const path of ['devhub-projects', 'workspaces', 'my-tasks', 'payments', 'project-applications']) {
      expect((await http.get(`/api/candidates/${path}`)).status).toBe(200);
    }
  });
});

describe('Lưu tin yêu thích', () => {
  test('lưu, lưu lại không lỗi, không lưu được tin đã đóng, dọn tin hết hạn', async () => {
    const http = api((await createCandidate()).token);
    const { job } = await createProject();
    const closed = await createProject({ jobAttrs: { status: 'CLOSED' } });
    const save = (id) => http.post('/api/candidates/saved-jobs', { type: 'project', job_id: id });
    expect((await save(job.id)).status).toBe(201);
    expect((await save(job.id)).status).toBe(200);
    expect((await save(closed.job.id)).status).toBe(400);
    expect((await save('abc')).status).toBe(400);
    expect((await http.get('/api/candidates/saved-jobs/ids')).status).toBe(200);
    expect((await http.get('/api/candidates/saved-jobs')).status).toBe(200);
    await job.update({ deadline: vnTime(-1, '09:00') });
    expect((await http.delete('/api/candidates/saved-jobs/expired')).body.data.removed).toBe(1);
    expect((await http.delete(`/api/candidates/saved-jobs/project/${job.id}`)).status).toBe(200);
  });
});

describe('Nhà tuyển dụng và Admin tìm ứng viên', () => {
  test('tìm theo tên, xem hồ sơ, lưu; ứng viên tắt chế độ tìm kiếm thì nhà tuyển dụng không xem được', async () => {
    const employer = await createEmployer();
    const admin = await createAdmin();
    const open = await createCandidate({ full_name: `Trần Công Khai ${uid()}` }, { privacy_settings: { is_searchable: true } });
    const hidden = await createCandidate({}, { privacy_settings: { is_searchable: false } });
    const http = api(employer.token);
    expect((await http.get(`/api/employer/candidates?keyword=${encodeURIComponent(open.user.full_name)}`)).status).toBe(200);
    expect((await http.get(`/api/employer/candidates/${open.profile.id}`)).status).toBe(200);
    expect((await http.get(`/api/employer/candidates/${hidden.profile.id}`)).status).toBe(403);
    expect((await http.get('/api/employer/candidates/abc')).status).toBe(404);
    expect((await http.post(`/api/employer/candidates/${open.profile.id}/save`)).status).toBeLessThan(300);
    expect((await http.post(`/api/employer/candidates/${hidden.profile.id}/save`)).status).toBe(403);
    expect((await api(admin.token).get('/api/admin/candidates')).status).toBe(200);
    expect((await api(admin.token).get(`/api/admin/candidates/${open.profile.id}`)).status).toBe(200);
  });
});

describe('Thông báo', () => {
  test('mỗi người chỉ thấy, đánh dấu và xóa được thông báo của mình', async () => {
    const a = await createCandidate();
    const b = await createCandidate();
    const n = await db.Notification.create({ user_id: a.user.id, type: 'TASK_ASSIGNED', title: 'Chào' });
    expect((await api(a.token).get('/api/notifications')).body.unreadCount).toBe(1);
    expect((await api(b.token).get('/api/notifications')).body.unreadCount).toBe(0);
    await api(b.token).put(`/api/notifications/${n.id}/read`);
    expect((await n.reload()).is_read).toBe(false);
    await api(a.token).put(`/api/notifications/${n.id}/read`);
    expect((await n.reload()).is_read).toBe(true);
    expect((await api(a.token).put('/api/notifications/read-all')).status).toBe(200);
    await api(b.token).delete(`/api/notifications/${n.id}`);
    expect(await db.Notification.count({ where: { id: n.id } })).toBe(1);
    await api(a.token).delete(`/api/notifications/${n.id}`);
    expect(await db.Notification.count({ where: { id: n.id } })).toBe(0);
  });
});

describe('Danh mục kỹ năng', () => {
  test('Admin thêm, sửa, xóa; không trùng tên; khách xem được danh sách', async () => {
    const http = api((await createAdmin()).token);
    const name = `Skill ${uid()}`;
    const { body, status } = await http.post('/api/admin/skills', { name });
    expect(status).toBe(201);
    expect((await http.post('/api/admin/skills', { name })).status).toBe(409);
    expect((await http.put(`/api/admin/skills/${body.data.id}`, { description: 'Mô tả' })).status).toBe(200);
    expect((await api().get('/api/skills')).body.data.some((s) => s.name === name)).toBe(true);
    expect((await http.get('/api/admin/skills')).status).toBe(200);
    expect((await http.delete(`/api/admin/skills/${body.data.id}`)).status).toBe(200);
  });
});
