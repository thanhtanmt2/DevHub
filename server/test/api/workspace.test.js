const { db, api, createAdmin, createCandidate, createProject, createApplication, addMember, createTask } = require('../helpers/factory');

let admin, ws, job, lead, worker;
beforeAll(async () => {
  admin = await createAdmin();
  ({ workspace: ws, job } = await createProject());
  lead = await addMember(ws, job, { role: 'LEAD' });
  worker = await addMember(ws, job);
});

describe('Thành viên Workspace', () => {
  test('chỉ thêm được ứng viên đã trúng tuyển, không thêm trùng', async () => {
    const c = await createCandidate();
    const http = api(admin.token);
    const add = () => http.post(`/api/workspaces/${ws.id}/members`, { candidate_profile_id: c.profile.id });
    expect((await add()).status).toBe(400);
    await createApplication(job, c.profile, { status: 'ACCEPTED' });
    const eligible = await http.get(`/api/workspaces/${ws.id}/eligible-candidates`);
    expect(eligible.body.data.map((x) => x.candidate_profile_id)).toContain(c.profile.id);
    expect((await add()).status).toBe(201);
    expect((await add()).status).toBe(409);
  });

  test('chỉ Admin cử Lead và xóa thành viên', async () => {
    const m = await addMember(ws, job);
    const roleUrl = `/api/workspaces/${ws.id}/members/${m.member.id}/role`;
    expect((await api(lead.token).put(roleUrl, { role: 'LEAD' })).status).toBe(403);
    expect((await api(admin.token).put(roleUrl, { role: 'SEP' })).status).toBe(422);
    expect((await api(admin.token).put(roleUrl, { role: 'LEAD' })).status).toBe(200);
    expect((await m.member.reload()).role).toBe('LEAD');
    expect((await api(lead.token).delete(`/api/workspaces/${ws.id}/members/${m.member.id}`)).status).toBe(403);
    expect((await api(admin.token).delete(`/api/workspaces/${ws.id}/members/${m.member.id}`)).status).toBe(200);
    expect((await m.member.reload()).status).toBe('REMOVED');
    expect((await api(m.token).get(`/api/workspaces/${ws.id}`)).status).toBe(403);
  });

  test('người ngoài không xem được Workspace, thống kê và nhật ký', async () => {
    const c = await createCandidate();
    for (const path of ['', '/stats']) {
      expect((await api(c.token).get(`/api/workspaces/${ws.id}${path}`)).status).toBe(403);
      expect((await api(worker.token).get(`/api/workspaces/${ws.id}${path}`)).status).toBe(200);
    }
    expect((await api(c.token).get(`/api/workspaces/${ws.id}/logs`)).status).toBe(403);
    expect((await api(admin.token).get(`/api/workspaces/${ws.id}/logs`)).status).toBe(200);
  });
});

describe('Cột tùy chỉnh trên bảng Kanban', () => {
  const url = () => `/api/workspaces/${ws.id}/columns`;

  test('Lead thêm, sửa, sắp xếp cột; thành viên thì không; tên trùng bị chặn', async () => {
    expect((await api(worker.token).post(url(), { name: 'Đang test' })).status).toBe(403);
    const a = await api(lead.token).post(url(), { name: 'Đang test', color: 'blue' });
    const b = await api(lead.token).post(url(), { name: 'Chờ deploy' });
    expect([a.status, b.status]).toEqual([201, 201]);
    expect((await api(lead.token).post(url(), { name: 'đang TEST' })).status).toBe(400);
    expect((await api(lead.token).post(url(), { name: 'Cần làm' })).status).toBe(400);
    expect((await api(lead.token).put(`${url()}/${a.body.data.id}`, { name: 'Kiểm thử' })).status).toBe(200);
    expect((await api(lead.token).put(`${url()}/${a.body.data.id}`, { color: 'mau-la' })).status).toBe(400);
    const sorted = await api(lead.token).put(`/api/workspaces/${ws.id}/columns-order`, { ids: [b.body.data.id, a.body.data.id] });
    expect(sorted.body.data.map((c) => c.id)).toEqual([b.body.data.id, a.body.data.id]);
    expect((await api(lead.token).put(`/api/workspaces/${ws.id}/columns-order`, { ids: [a.body.data.id] })).status).toBe(400);
  });

  test('xóa cột thì task trong cột quay về "Đang làm", không bị mất', async () => {
    const col = await api(admin.token).post(url(), { name: 'Cột tạm' });
    const task = await createTask(ws, { status: 'IN_PROGRESS', column_id: col.body.data.id });
    const res = await api(admin.token).delete(`${url()}/${col.body.data.id}`);
    expect(res.body.data.moved_tasks).toBe(1);
    await task.reload();
    expect(task).toMatchObject({ column_id: null, status: 'IN_PROGRESS' });
  });

  test('đổi tên Workspace', async () => {
    expect((await api(lead.token).put(`/api/workspaces/${ws.id}`, { name: 'A' })).status).toBe(400);
    expect((await api(lead.token).put(`/api/workspaces/${ws.id}`, { name: 'Nhóm thương mại điện tử' })).status).toBe(200);
    expect((await db.Workspace.findByPk(ws.id)).name).toBe('Nhóm thương mại điện tử');
  });
});
