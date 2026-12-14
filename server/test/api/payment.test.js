// Luật thanh toán: mỗi thành viên một khoản, từ 1.000đ; KPI-06: đóng dự án thì có khoản thù lao và chấm điểm được
const { db, api, createAdmin, createCandidate, createProject, addMember, createTask } = require('../helpers/factory');

let admin;
beforeAll(async () => { admin = await createAdmin(); });
const http = () => api(admin.token);
const pay = (member, amount) => http().post('/api/admin/payments', { workspace_member_id: member.id, amount });

async function newMember(options) {
  const ctx = await createProject(options);
  return { ...ctx, ...(await addMember(ctx.workspace, ctx.job)) };
}

describe('Tạo khoản thanh toán', () => {
  test.each([
    [999, 400], [0, 400], [-5000, 400], [1000, 201], [2500000, 201],
  ])('số tiền %i → %i', async (amount, expected) => {
    const { member } = await newMember();
    expect((await pay(member, amount)).status).toBe(expected);
  });

  test('số tiền không phải số → 422', async () => {
    const { member } = await newMember();
    expect((await pay(member, 'nhiều tiền')).status).toBe(422);
  });

  test('mỗi thành viên chỉ có một khoản: tạo lại khi chưa trả thì chỉ cập nhật số tiền', async () => {
    const { member } = await newMember();
    const first = await pay(member, 1000000);
    const second = await pay(member, 2000000);
    expect(second.status).toBe(200);
    expect(second.body.data.id).toBe(first.body.data.id);
    const rows = await db.Payment.findAll({ where: { workspace_member_id: member.id } });
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].amount)).toBe(2000000);
  });

  test('đã thanh toán rồi thì không tạo lại được → 409', async () => {
    const { member } = await newMember();
    const { body } = await pay(member, 1000000);
    await http().put(`/api/admin/payments/${body.data.id}/process`, { status: 'PAID' });
    expect((await pay(member, 1000000)).status).toBe(409);
    expect(await db.Payment.count({ where: { workspace_member_id: member.id } })).toBe(1);
  });

  test('hai yêu cầu cùng lúc vẫn chỉ có một khoản trong cơ sở dữ liệu', async () => {
    const { member } = await newMember();
    const results = await Promise.all([1, 2, 3, 4].map(() => pay(member, 1000000)));
    expect(results.every((r) => [200, 201, 409].includes(r.status))).toBe(true);
    expect(await db.Payment.count({ where: { workspace_member_id: member.id } })).toBe(1);
  });

  test('cơ sở dữ liệu tự chặn khoản thứ hai của cùng một thành viên', async () => {
    const { member } = await newMember();
    const row = { workspace_member_id: member.id, amount: 1000, status: 'PENDING' };
    await db.Payment.create(row);
    await expect(db.Payment.create(row)).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });
  });
});

describe('Xử lý khoản thanh toán', () => {
  const create = async () => { const m = await newMember(); return { ...m, id: (await pay(m.member, 1000000)).body.data.id }; };

  test('đánh dấu đã trả, không trả hai lần, hoàn tác khi nhầm', async () => {
    const { id } = await create();
    const process = (body) => http().put(`/api/admin/payments/${id}/process`, body);
    const paid = await process({ status: 'PAID', transaction_code: 'FT001' });
    expect(paid.status).toBe(200);
    expect(paid.body.data.paid_at).toBeTruthy();
    expect((await process({ status: 'PAID' })).status).toBe(400);
    const undone = await process({ status: 'PENDING' });
    expect(undone.body.data).toMatchObject({ status: 'PENDING', paid_at: null, transaction_code: null });
  });

  test('đã trả thì không sửa số tiền, không xóa được', async () => {
    const { id } = await create();
    await http().put(`/api/admin/payments/${id}/process`, { status: 'PAID' });
    expect((await http().put(`/api/admin/payments/${id}`, { amount: 5000 })).status).toBe(400);
    expect((await http().delete(`/api/admin/payments/${id}`)).status).toBe(400);
  });

  test('chưa trả thì sửa được (từ 1.000đ) và xóa được', async () => {
    const { id } = await create();
    expect((await http().put(`/api/admin/payments/${id}`, { amount: 999 })).status).toBe(400);
    expect((await http().put(`/api/admin/payments/${id}`, { amount: 3000000 })).status).toBe(200);
    expect((await http().delete(`/api/admin/payments/${id}`)).status).toBe(200);
    expect((await http().delete(`/api/admin/payments/${id}`)).status).toBe(404);
  });

  test('ảnh minh chứng phải là ảnh đã tải lên máy chủ', async () => {
    const { id } = await create();
    for (const proof_image_url of ['https://la.com/a.png', '/uploads/images/../../.env', '/uploads/images/khong-co.png']) {
      expect((await http().put(`/api/admin/payments/${id}/proof`, { proof_image_url })).status).toBe(400);
    }
  });

  test('ứng viên xem được khoản của mình, không gọi được API của Admin', async () => {
    const { token, member } = await create();
    const mine = await api(token).get('/api/candidates/payments');
    expect(mine.status).toBe(200);
    expect((await api(token).get('/api/admin/payments')).status).toBe(403);
    expect((await api(token).post('/api/admin/payments', { workspace_member_id: member.id, amount: 1000000 })).status).toBe(403);
  });

  test('nhắc bổ sung tài khoản ngân hàng: gửi một lần, nhắc lại ngay thì bị chặn, có tài khoản rồi thì thôi', async () => {
    const { member, token } = await newMember();
    const remind = () => http().post('/api/admin/payments/remind-bank-info', { workspace_member_id: member.id });
    expect((await remind()).status).toBe(200);
    expect((await remind()).status).toBe(429);
    await api(token).post('/api/candidates/payment-info', { account_holder_name: 'NGUYEN VAN A', bank_name: 'VCB', account_number: '0123456789' });
    expect((await remind()).status).toBe(400);
  });

  test('danh sách thanh toán và danh sách thành viên của Admin', async () => {
    const { member } = await create();
    const members = await http().get('/api/admin/payments/members');
    expect(members.body.data.some((m) => m.id === member.id)).toBe(true);
    expect((await http().get('/api/admin/payments')).status).toBe(200);
  });
});

describe('Tạo thanh toán theo dự án', () => {
  test('chỉ tạo cho người chưa có khoản và vị trí có thù lao', async () => {
    const { workspace, job, project, member } = await newMember({ budget: 4000000 });
    const unpaidJob = await db.ProjectJob.create({ project_id: project.id, title: 'Tình nguyện', budget: 0 });
    await addMember(workspace, job);
    await addMember(workspace, unpaidJob);
    await pay(member, 1000000);
    const res = await http().post('/api/admin/payments/batch-project', { workspace_id: workspace.id });
    expect(res.body).toMatchObject({ created_count: 1, skipped_existing: 1, skipped_no_budget: 1 });
    const again = await http().post('/api/admin/payments/batch-project', { workspace_id: workspace.id });
    expect(again.body.created_count).toBe(0);
  });
});

describe('Đóng dự án và chấm điểm (KPI-06)', () => {
  const close = (project, body = {}) => http().post(`/api/admin/projects/${project.id}/close`, body);
  const evaluate = (workspace, member, score) => http().post(`/api/admin/workspaces/${workspace.id}/members/${member.id}/evaluate`, { score, comment: 'Tốt' });

  test('còn việc chưa xong thì phải xác nhận mới đóng được', async () => {
    const { project, workspace } = await newMember();
    await createTask(workspace, {});
    const res = await close(project);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('OPEN_TASKS');
    expect((await close(project, { force: true })).status).toBe(200);
    expect((await close(project)).status).toBe(400);
  });

  test('đóng dự án: tự tạo khoản thù lao cho từng thành viên và khóa Workspace', async () => {
    const { project, workspace, job, member, token } = await newMember({ budget: 6000000 });
    await addMember(workspace, job);
    const res = await close(project);
    expect(res.body.auto_created_payments).toBe(2);
    const payment = await db.Payment.findOne({ where: { workspace_member_id: member.id } });
    expect(Number(payment.amount)).toBe(6000000);
    expect((await workspace.reload()).status).toBe('CLOSED');
    const create = await http().post(`/api/tasks/workspace/${workspace.id}`, { title: 'Việc mới' });
    expect(create.body.code).toBe('WORKSPACE_CLOSED');
    expect((await api(token).get(`/api/candidates/workspaces`)).status).toBe(200);
  });

  test('chỉ chấm điểm sau khi đóng dự án; điểm 0–10; điểm năng lực là trung bình các dự án', async () => {
    const candidate = await createCandidate();
    const a = await createProject();
    const b = await createProject();
    const ma = await addMember(a.workspace, a.job, { candidate });
    const mb = await addMember(b.workspace, b.job, { candidate });
    expect((await evaluate(a.workspace, ma.member, 8)).status).toBe(400);
    await close(a.project);
    await close(b.project);
    expect((await evaluate(a.workspace, ma.member, 11)).status).toBe(422);
    expect((await evaluate(a.workspace, ma.member, 9)).status).toBe(200);
    expect((await evaluate(b.workspace, mb.member, 8)).body.new_avg_score).toBe(8.5);
    await candidate.profile.reload();
    expect(Number(candidate.profile.competency_score)).toBe(8.5);

    const rank = await api(candidate.token).get('/api/candidates/rank');
    expect(rank.body.data).toMatchObject({ points: 17, completed_projects: 2, counted_projects: 2, avg_score: 8.5, grade: 'Giỏi' });
    expect(rank.body.data.tier.key).toBe('bronze');
  });

  test('chấm cả dự án một lần: đủ người, không nhận người ngoài dự án, gửi lại thì không lưu trùng', async () => {
    const { project, workspace, job, member } = await newMember();
    const second = await addMember(workspace, job);
    const stranger = await newMember();
    await close(project);
    const url = `/api/admin/projects/${project.id}/evaluations`;
    expect((await http().post(url, { evaluations: [{ member_id: stranger.member.id, score: 9 }] })).status).toBe(400);
    const evaluations = [{ member_id: member.id, score: 9 }, { member_id: second.member.id, score: 4 }];
    expect((await http().post(url, { evaluations })).body.data).toMatchObject({ saved: 2, summary: { total: 2, evaluated: 2 } });
    expect((await http().post(url, { evaluations })).body.data).toMatchObject({ saved: 0, unchanged: 2 });
    const list = await http().get(url);
    expect(list.body.data.summary).toEqual({ total: 2, evaluated: 2 });
    expect(await db.CandidateEvaluation.count({ where: { workspace_member_id: [member.id, second.member.id] } })).toBe(2);
  });

  test('dự án đã hủy thì không đóng được', async () => {
    const { project } = await createProject({ status: 'CANCELLED' });
    expect((await close(project)).status).toBe(400);
  });
});
