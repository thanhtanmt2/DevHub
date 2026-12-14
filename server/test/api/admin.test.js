const request = require('supertest');
const { api, app, createAdmin, createEmployer, createProject, addMember, createApplication, createCandidate } = require('../helpers/factory');

const download = (token, url) => request(app).get(url).set('Authorization', `Bearer ${token}`).buffer().parse((res, done) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => done(null, Buffer.concat(chunks)));
});

let admin;
beforeAll(async () => {
  admin = await createAdmin();
  const { workspace, job } = await createProject();
  await addMember(workspace, job);
  await createApplication(job, (await createCandidate()).profile);
});

describe('Trang quản trị', () => {
  test.each(['/api/admin/stats', '/api/admin/dashboard', '/api/admin/logs', '/api/admin/jobs'])('%s → 200', async (url) => {
    expect((await api(admin.token).get(url)).status).toBe(200);
  });

  test('thống kê của nhà tuyển dụng', async () => {
    expect((await api((await createEmployer()).token).get('/api/employer/stats')).status).toBe(200);
  });

  test.each(['payments', 'evaluations', 'applications'])('xuất Excel "%s" ra tệp .xlsx hợp lệ', async (name) => {
    const res = await download(admin.token, `/api/admin/export/${name}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/spreadsheetml/);
    expect(res.body.subarray(0, 2).toString()).toBe('PK');
  });
});

describe('Xử lý yêu cầu sai', () => {
  test('đường dẫn không có → 404, JSON hỏng → 400, UUID sai → 404', async () => {
    expect((await api().get('/api/khong-co')).status).toBe(404);
    expect((await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{hỏng')).status).toBe(400);
    expect((await api(admin.token).get('/api/admin/projects/abc')).status).toBe(404);
  });

  test('chức năng AI báo rõ khi máy chủ chưa có khóa, không lỗi 500', async () => {
    const { workspace } = await createProject();
    const res = await api(admin.token).post(`/api/tasks/workspace/${workspace.id}/ai-generate`, { mode: 'suggest' });
    expect(res.status).toBe(503);
  });

  test('tải CV lên khi chưa đăng nhập → 401', async () => {
    expect((await request(app).post('/api/upload/cv').attach('cv', Buffer.from('%PDF-1.4'), 'a.pdf')).status).toBe(401);
  });

  test('tải lên tệp không phải CV bị từ chối bằng lỗi 4xx', async () => {
    const res = await request(app).post('/api/upload/cv').set('Authorization', `Bearer ${admin.token}`).attach('cv', Buffer.from('MZ'), 'virus.exe');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});
