// KPI-05: 100% công việc ở cột "Hoàn thành" đã qua bước nghiệm thu; người thực hiện không tự nghiệm thu việc của mình
const { db, api, vnTime, createAdmin, createCandidate, createProject, addMember, createTask } = require('../helpers/factory');

const LINK = 'https://github.com/nhom/san-pham';

let admin, ws, job, lead, worker, outsider;
beforeAll(async () => {
  admin = await createAdmin();
  ({ workspace: ws, job } = await createProject());
  lead = await addMember(ws, job, { role: 'LEAD' });
  worker = await addMember(ws, job);
  outsider = await createCandidate();
});

const submit = (who, task, body = { product_url: LINK }) => api(who.token).post(`/api/tasks/${task.id}/submissions`, body);
const review = (who, task, body) => api(who.token).put(`/api/tasks/${task.id}/review`, body);
const move = (who, task, status) => api(who.token).put(`/api/tasks/${task.id}`, { status });

describe('Nghiệm thu công việc', () => {
  test('đi đúng luồng: nhận việc → nộp sản phẩm → người quản lý duyệt → Hoàn thành', async () => {
    const task = await createTask(ws, { assignees: [worker.member] });
    expect((await move(worker, task, 'IN_PROGRESS')).status).toBe(200);
    expect((await submit(worker, task)).status).toBe(201);
    expect((await review(lead, task, { action: 'APPROVE' })).status).toBe(200);
    await task.reload();
    expect(task.status).toBe('DONE');
    expect(task.review_status).toBe('APPROVED');
    expect(task.reviewed_at).toBeTruthy();
  });

  test('Lead là người thực hiện thì không thể tự nghiệm thu việc của mình', async () => {
    const task = await createTask(ws, { assignees: [lead.member], status: 'REVIEW' });
    const res = await review(lead, task, { action: 'APPROVE' });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/không thể tự nghiệm thu/);
    await task.reload();
    expect(task.status).toBe('REVIEW');
  });

  test('Lead làm chung với người khác cũng không được tự nghiệm thu', async () => {
    const task = await createTask(ws, { assignees: [lead.member, worker.member], status: 'REVIEW' });
    expect((await review(lead, task, { action: 'APPROVE' })).status).toBe(403);
    expect((await review(admin, task, { action: 'APPROVE' })).status).toBe(200);
  });

  test('thành viên thường không có quyền nghiệm thu', async () => {
    const task = await createTask(ws, { assignees: [worker.member], status: 'REVIEW' });
    expect((await review(worker, task, { action: 'APPROVE' })).status).toBe(403);
  });

  test.each(['TODO', 'IN_PROGRESS', 'REVIEW'])('không ai kéo thẳng task từ %s sang Hoàn thành được, kể cả Admin', async (status) => {
    const task = await createTask(ws, { assignees: [worker.member], status });
    for (const who of [worker, lead, admin]) expect((await move(who, task, 'DONE')).status).toBe(400);
    await task.reload();
    expect(task.status).toBe(status);
  });

  test('không kéo thẳng sang Chờ duyệt được, phải nộp sản phẩm', async () => {
    const task = await createTask(ws, { assignees: [worker.member], status: 'IN_PROGRESS' });
    expect((await move(worker, task, 'REVIEW')).status).toBe(400);
  });

  test('chưa gửi duyệt thì không nghiệm thu được', async () => {
    const task = await createTask(ws, { assignees: [worker.member], status: 'IN_PROGRESS' });
    expect((await review(admin, task, { action: 'APPROVE' })).status).toBe(400);
  });

  test('yêu cầu sửa phải có nội dung; sau đó task quay về Đang làm và nộp lại được bản 2', async () => {
    const task = await createTask(ws, { assignees: [worker.member], status: 'IN_PROGRESS' });
    await submit(worker, task);
    expect((await review(lead, task, { action: 'REVISION' })).status).toBe(400);
    expect((await review(lead, task, { action: 'REVISION', review_note: 'Thiếu trang đăng nhập' })).status).toBe(200);
    await task.reload();
    expect(task.status).toBe('IN_PROGRESS');
    const again = await submit(worker, task);
    expect(again.body.data.version).toBe(2);
    const list = await api(worker.token).get(`/api/tasks/${task.id}/submissions`);
    expect(list.body.data).toHaveLength(2);
  });

  test('task đã nghiệm thu thì không sửa, không xóa, không duyệt lại được', async () => {
    const task = await createTask(ws, { assignees: [worker.member], status: 'DONE' });
    expect((await api(admin.token).put(`/api/tasks/${task.id}`, { title: 'Đổi tên' })).status).toBe(400);
    expect((await api(admin.token).delete(`/api/tasks/${task.id}`)).status).toBe(400);
    expect((await review(admin, task, { action: 'APPROVE' })).status).toBe(400);
  });
});

describe('Nộp sản phẩm', () => {
  test('phải có link hoặc file', async () => {
    const task = await createTask(ws, { assignees: [worker.member], status: 'IN_PROGRESS' });
    expect((await submit(worker, task, { note: 'Xong rồi' })).status).toBe(400);
  });

  test.each(['javascript:alert(1)', 'ftp://may-chu/file', 'khong-phai-link'])('từ chối link "%s"', async (product_url) => {
    const task = await createTask(ws, { assignees: [worker.member], status: 'IN_PROGRESS' });
    expect((await submit(worker, task, { product_url })).status).toBe(400);
  });

  test('còn đầu việc con chưa xong thì chưa được nộp', async () => {
    const task = await createTask(ws, { assignees: [worker.member], status: 'IN_PROGRESS' });
    const sub = await api(worker.token).post(`/api/tasks/${task.id}/subtasks`, { title: 'Viết tài liệu' });
    expect(sub.status).toBe(201);
    expect((await submit(worker, task)).status).toBe(400);
    await api(worker.token).put(`/api/tasks/${task.id}/subtasks/${sub.body.data.id}`, { is_done: true });
    expect((await submit(worker, task)).status).toBe(201);
  });

  test('người không được giao thì không nộp được', async () => {
    const other = await addMember(ws, job);
    const task = await createTask(ws, { assignees: [worker.member], status: 'IN_PROGRESS' });
    expect((await submit(other, task)).status).toBe(403);
  });
});

describe('Quyền trong Workspace', () => {
  test('người ngoài không xem được danh sách và chi tiết task', async () => {
    const task = await createTask(ws, {});
    expect((await api(outsider.token).get(`/api/tasks/workspace/${ws.id}`)).status).toBe(403);
    expect((await api(outsider.token).get(`/api/tasks/${task.id}`)).status).toBe(403);
    expect((await api(worker.token).get(`/api/tasks/${task.id}`)).status).toBe(200);
  });

  test('chỉ Admin và Lead được tạo task', async () => {
    const url = `/api/tasks/workspace/${ws.id}`;
    expect((await api(worker.token).post(url, { title: 'Task' })).status).toBe(403);
    const res = await api(lead.token).post(url, { title: 'Dựng giao diện', priority: 'HIGH', assignee_ids: [worker.member.id], sub_tasks: ['Vẽ khung'], deadline: vnTime(5, '09:00') });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'TODO', priority: 'HIGH' });
    expect(res.body.data.Assignees).toHaveLength(1);
  });

  test('dữ liệu task sai bị từ chối', async () => {
    const url = `/api/tasks/workspace/${ws.id}`;
    const http = api(admin.token);
    expect((await http.post(url, { title: '' })).status).toBe(422);
    expect((await http.post(url, { title: 'A', priority: 'GẤP' })).status).toBe(400);
    expect((await http.post(url, { title: 'A', deadline: '2020-01-01' })).status).toBe(400);
    const stranger = await addMember((await createProject()).workspace, job);
    expect((await http.post(url, { title: 'A', assignee_ids: [stranger.member.id] })).status).toBe(400);
  });

  test('thành viên không sửa được tiêu đề, nhưng tự nhận được task chưa có ai làm', async () => {
    const task = await createTask(ws, {});
    expect((await api(worker.token).put(`/api/tasks/${task.id}`, { title: 'Đổi' })).status).toBe(403);
    expect((await api(worker.token).put(`/api/tasks/${task.id}`, { assignee_ids: [worker.member.id] })).status).toBe(200);
    expect(await db.TaskAssignee.count({ where: { task_id: task.id } })).toBe(1);
  });

  test('tạo nhiều task một lần: một dòng sai thì không tạo dòng nào', async () => {
    const url = `/api/tasks/workspace/${ws.id}/bulk`;
    const before = await db.Task.count({ where: { workspace_id: ws.id } });
    expect((await api(lead.token).post(url, { tasks: [{ title: 'Một' }, { title: '' }] })).status).toBe(400);
    expect(await db.Task.count({ where: { workspace_id: ws.id } })).toBe(before);
    const ok = await api(lead.token).post(url, { tasks: [{ title: 'Một', assignee_ids: [worker.member.id] }, { title: 'Hai' }] });
    expect(ok.status).toBe(201);
    expect(ok.body.count).toBe(2);
  });

  test('bình luận: người được giao viết được, chỉ người viết hoặc quản lý mới xóa được', async () => {
    const task = await createTask(ws, { assignees: [worker.member] });
    const url = `/api/tasks/${task.id}/comments`;
    const other = await addMember(ws, job);
    expect((await api(other.token).post(url, { content: 'Xin chào' })).status).toBe(403);
    const c = await api(worker.token).post(url, { content: 'Em đang làm' });
    expect(c.status).toBe(201);
    expect((await api(other.token).delete(`${url}/${c.body.data.id}`)).status).toBe(403);
    expect((await api(lead.token).delete(`${url}/${c.body.data.id}`)).status).toBe(200);
  });

  test('đính kèm liên kết vào task rồi gỡ ra', async () => {
    const task = await createTask(ws, { assignees: [worker.member], status: 'IN_PROGRESS' });
    const url = `/api/tasks/${task.id}/attachments`;
    expect((await api(worker.token).post(url, { kind: 'LINK', url: 'javascript:alert(1)' })).status).toBe(400);
    const res = await api(worker.token).post(url, { kind: 'LINK', url: 'https://figma.com/file/1', name: 'Thiết kế' });
    expect(res.status).toBe(201);
    expect((await api(worker.token).delete(`${url}/${res.body.data.id}`)).status).toBe(200);
  });

  test('Lead xóa được task chưa nghiệm thu, thành viên thì không', async () => {
    const task = await createTask(ws, {});
    expect((await api(worker.token).delete(`/api/tasks/${task.id}`)).status).toBe(403);
    expect((await api(lead.token).delete(`/api/tasks/${task.id}`)).status).toBe(200);
  });
});
