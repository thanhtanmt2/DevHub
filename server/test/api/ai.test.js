// Các chức năng dùng Gemini: đọc CV, đọc file mô tả công việc, gợi ý task.
// Gemini được giả lập: kiểm tra DevHub gửi gì đi và xử lý câu trả lời thế nào, không gọi dịch vụ thật.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { app, db, api, uid, createCandidate, createEmployer, createProject, addMember, createTask } = require('../helpers/factory');

const CV_DIR = path.join(__dirname, '../../uploads/cvs');
const cvFiles = [];
const realFetch = global.fetch;

const answer = (data) => ({
  ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: typeof data === 'string' ? data : JSON.stringify(data) }] } }] }),
});
const failure = (status) => ({ ok: false, status, text: async () => 'lỗi giả lập' });
const sentPrompt = () => JSON.parse(global.fetch.mock.calls[0][1].body).contents[0].parts.map((p) => p.text || '').join('\n');

beforeEach(() => {
  process.env.GEMINI_API_KEY = 'khoa-gia';
  global.fetch = jest.fn();
});
afterEach(() => {
  process.env.GEMINI_API_KEY = '';
  global.fetch = realFetch;
});
afterAll(() => cvFiles.forEach((f) => fs.rmSync(f, { force: true })));

// Ghi một file PDF giả vào uploads/cvs, xóa lại sau khi chạy xong
function fakeCvFile() {
  const name = `kiem-thu-${uid()}.pdf`;
  const file = path.join(CV_DIR, name);
  fs.writeFileSync(file, '%PDF-1.4 noi dung gia');
  cvFiles.push(file);
  return { file_url: `/uploads/cvs/${name}`, file_name: name };
}

async function candidateWithCv() {
  const c = await createCandidate();
  const file = fakeCvFile();
  const cv = await db.CandidateCv.create({ candidate_profile_id: c.profile.id, name: 'CV kiểm thử', ...file, is_default: true });
  return { ...c, cv };
}

describe('Lọc kỹ năng khi thêm CV', () => {
  test('chỉ thêm kỹ năng có trong hệ thống và gửi đúng câu hướng dẫn tiếng Việt', async () => {
    const skill = await db.Skill.create({ name: `KyNang-${uid()}` });
    const c = await createCandidate();
    global.fetch.mockResolvedValue(answer([skill.name.toUpperCase(), 'Kỹ năng không tồn tại']));

    const res = await api(c.token).post('/api/candidates/cvs', { name: 'CV', ...fakeCvFile() });

    expect(res.status).toBe(201);
    expect(res.body.added_skills).toEqual([skill.name]);
    // Câu hướng dẫn từng bị vỡ phông (chữ "kỹ năng" thành ký tự lạ) nên kiểm tra luôn nội dung gửi đi
    expect(sentPrompt()).toContain('Đây là CV của một ứng viên');
    expect(sentPrompt()).toContain(skill.name);
  });

  test('Gemini lỗi thì CV vẫn được lưu', async () => {
    const c = await createCandidate();
    const silent = jest.spyOn(console, 'error').mockImplementation(() => {});
    await db.Skill.create({ name: `KyNang-${uid()}` });
    global.fetch.mockResolvedValue(failure(500));

    const res = await api(c.token).post('/api/candidates/cvs', { name: 'CV', ...fakeCvFile() });
    silent.mockRestore();

    expect(res.status).toBe(201);
    expect(res.body.added_skills).toEqual([]);
  });
});

describe('Đọc CV và nhập vào hồ sơ', () => {
  test('trả bản xem trước: thông tin, kỹ năng, kinh nghiệm; chưa lưu gì', async () => {
    const skill = await db.Skill.create({ name: `KyNang-${uid()}` });
    const c = await candidateWithCv();
    global.fetch.mockResolvedValue(answer({
      personal_info: { professional_title: 'Kỹ sư kiểm thử', phone: '0912345678' },
      skills: [skill.name],
      experiences: [
        { type: 'COMPANY', name: 'Công ty ABC', role: 'Tester', start_date: '2024-01', end_date: null, tasks: ['Viết test case'], technologies: ['Jest'] },
        { type: 'PROJECT', name: 'Dự án X', role: 'Tester', parent_company: 'Công ty ABC', tasks: [], technologies: [] },
        { type: 'PROJECT', name: 'Dự án Y', role: 'Tester', parent_company: 'Không rõ', tasks: [], technologies: [] },
      ],
    }));

    const res = await api(c.token).post(`/api/candidates/cvs/${c.cv.id}/parse`, { modes: ['info', 'skills', 'experience'] });

    expect(res.status).toBe(200);
    const { personal_info: info, skills, experiences } = res.body.data;
    expect(info.find((i) => i.field === 'phone')).toMatchObject({ cv_value: '0912345678', status: 'new' });
    expect(skills).toEqual([{ skill_id: skill.id, name: skill.name, already: false }]);
    expect(experiences[1].parent_ref).toBe(`k:${experiences[0].key}`);
    expect(experiences[2]).toMatchObject({ type: 'PERSONAL', parent_ref: null }); // không rõ công ty thì thành dự án cá nhân
    expect(await db.CandidateSkill.count({ where: { candidate_profile_id: c.profile.id } })).toBe(0);
  });

  test('lưu phần đã chọn, báo lỗi riêng cho số điện thoại sai', async () => {
    const skill = await db.Skill.create({ name: `KyNang-${uid()}` });
    const c = await candidateWithCv();

    const res = await api(c.token).post('/api/candidates/cvs/import', {
      personal_info: { professional_title: 'Kỹ sư kiểm thử', phone: '123' },
      skill_ids: [skill.id],
      experiences: [{ key: 'cv-0', type: 'COMPANY', company_name: 'Công ty ABC', job_title: 'Tester', start_date: '2024-01-01', tasks: [], technologies: [], action: 'create' }],
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ info_updated: 1, skills_added: 1, experiences_created: 1 });
    expect(res.body.data.errors.map((e) => e.key)).toEqual(['phone']);
    await c.profile.reload();
    expect(c.profile.professional_title).toBe('Kỹ sư kiểm thử');
  });

  test('link dài có dấu "?" không làm treo máy chủ', async () => {
    const c = await candidateWithCv();
    const started = Date.now();
    const res = await api(c.token).post('/api/candidates/cvs/import', {
      personal_info: { portfolio_url: `https://example.com/${'a'.repeat(60)}?x=1` },
    });

    expect(res.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(2000); // biểu thức cũ chạy gấp đôi thời gian cho mỗi ký tự thêm vào
  });

  test('Gemini quá tải tạm thời (503) thì tự gọi lại, người dùng vẫn nhận được kết quả', async () => {
    const c = await candidateWithCv();
    global.fetch.mockResolvedValueOnce(failure(503)).mockResolvedValueOnce(failure(503)).mockResolvedValue(answer({ skills: [] }));

    const res = await api(c.token).post(`/api/candidates/cvs/${c.cv.id}/parse`, { mode: 'skills' });

    expect(res.status).toBe(200);
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  test('Gemini quá tải kéo dài thì dừng sau 3 lần và báo lỗi', async () => {
    const c = await candidateWithCv();
    const silent = jest.spyOn(console, 'error').mockImplementation(() => {});
    global.fetch.mockResolvedValue(failure(503));

    const res = await api(c.token).post(`/api/candidates/cvs/${c.cv.id}/parse`, { mode: 'skills' });
    silent.mockRestore();

    expect(res.status).toBe(503);
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  test('CV của người khác: 404', async () => {
    const owner = await candidateWithCv();
    const other = await createCandidate();
    const res = await api(other.token).post(`/api/candidates/cvs/${owner.cv.id}/parse`, { mode: 'info' });
    expect(res.status).toBe(404);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('Đọc file mô tả công việc', () => {
  const upload = (token, content = 'Tuyển lập trình viên', name = 'jd.txt') =>
    request(app).post('/api/employer/jobs/parse-file').set('Authorization', `Bearer ${token}`).attach('file', Buffer.from(content), name);

  test('chuẩn hóa câu trả lời: đổi lương ngược, bỏ giá trị lạ, chỉ giữ kỹ năng có trong hệ thống', async () => {
    const skill = await db.Skill.create({ name: `KyNang-${uid()}` });
    const employer = await createEmployer();
    global.fetch.mockResolvedValue(answer({
      title: 'Backend Developer', work_type: 'BAN_THOI_GIAN_LA', quantity: 2, position_level: 'JUNIOR',
      salary_min: 25000000, salary_max: 15000000, deadline: '2020-01-01', skills: [skill.name, 'Không có'],
    }));

    const res = await upload(employer.token);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      title: 'Backend Developer', work_type: '', quantity: 2, position_level: 'JUNIOR',
      salary_min: 15000000, salary_max: 25000000, deadline: '', deadline_expired: true, skill_ids: [skill.id],
    });
  });

  test.each([
    ['dịch vụ AI quá tải', () => global.fetch.mockResolvedValue(failure(429)), 503],
    ['dịch vụ AI báo 503 kéo dài', () => global.fetch.mockResolvedValue(failure(503)), 503],
    ['mất kết nối tới dịch vụ AI', () => global.fetch.mockRejectedValue(new Error('timeout')), 503],
    ['AI trả về nội dung không đọc được', () => global.fetch.mockResolvedValue(answer('không phải JSON')), 422],
    ['máy chủ chưa có khóa Gemini', () => { process.env.GEMINI_API_KEY = ''; }, 503],
  ])('%s: báo lỗi rõ ràng', async (_name, setup, status) => {
    const employer = await createEmployer();
    const silent = jest.spyOn(console, 'error').mockImplementation(() => {});
    setup();
    const res = await upload(employer.token);
    silent.mockRestore();
    expect(res.status).toBe(status);
    expect(res.body.message).toMatch(/AI/);
  });
});

describe('AI gợi ý task', () => {
  test('trưởng nhóm nhận gợi ý, kèm cảnh báo task trùng và người được gợi ý giao', async () => {
    const { workspace, job } = await createProject();
    const leader = await addMember(workspace, job, { role: 'LEAD' });
    const existing = await createTask(workspace, { title: 'Thiết kế trang chủ' });
    global.fetch.mockResolvedValue(answer({
      summary: 'Tóm tắt',
      tasks: [
        { title: 'Thiết kế trang chủ', description: 'a', priority: 'HIGH', labels: ['Design', 'NhãnLạ'], sub_tasks: [], assignee_keys: ['M1', 'M99'] },
        { title: 'Viết API đăng nhập', description: 'b', priority: 'SIEU_GAP', labels: [], sub_tasks: ['x'], assignee_keys: [], deadline: '2020-01-01' },
        { title: '   ', description: 'bỏ qua vì không có tên', priority: 'LOW', labels: [], sub_tasks: [], assignee_keys: [] },
      ],
    }));

    const res = await api(leader.token).post(`/api/tasks/workspace/${workspace.id}/ai-generate`, { mode: 'suggest' });

    expect(res.status).toBe(200);
    const { tasks } = res.body.data;
    expect(tasks).toHaveLength(2);
    expect(tasks[0]).toMatchObject({ labels: ['Design'], assignee_ids: [leader.member.id], duplicate_of: existing.title });
    expect(tasks[1]).toMatchObject({ priority: 'MEDIUM', deadline: '', deadline_expired: true, duplicate_of: null });
    expect(await db.Task.count({ where: { workspace_id: workspace.id } })).toBe(1); // chỉ gợi ý, chưa tạo task
  });

  test('thành viên thường không được dùng', async () => {
    const { workspace, job } = await createProject();
    const member = await addMember(workspace, job);
    const res = await api(member.token).post(`/api/tasks/workspace/${workspace.id}/ai-generate`, { mode: 'suggest' });
    expect(res.status).toBe(403);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
