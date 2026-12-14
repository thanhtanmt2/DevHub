// KPI-04: 100% ca phỏng vấn trùng giờ hoặc ngoài giờ rảnh bị hệ thống chặn
const { Op } = require('sequelize');
const { db, api, vnTime, vnDate, createAdmin, createCandidate, createProject, createApplication, createInterviewer } = require('../helpers/factory');

const MEET = 'https://meet.google.com/abc-defg-hij';
const SCORES = { technical: 8, problem_solving: 7, experience: 6, communication: 9, culture_fit: 8 };

let admin;
beforeAll(async () => { admin = await createAdmin(); });

// Một hồ sơ ứng tuyển mới trong một dự án mới
async function newApplication(candidate) {
  const c = candidate || (await createCandidate());
  const ctx = await createProject();
  return { ...ctx, candidate: c, application: await createApplication(ctx.job, c.profile) };
}
const schedule = (applicationId, interviewer, time, extra = {}) =>
  api(admin.token).post(`/api/admin/project-applications/${applicationId}/schedule-interview`, {
    interviewer_id: interviewer.id, interview_time: time?.toISOString(), meet_url: MEET, interview_duration: 60, ...extra,
  });

describe('Admin đặt lịch phỏng vấn', () => {
  test('khung giờ trống thì đặt được và hồ sơ chuyển sang Phỏng vấn', async () => {
    const { application } = await newApplication();
    const time = vnTime(3, '09:00');
    const res = await schedule(application.id, await createInterviewer(), time);
    expect(res.status).toBe(200);
    await application.reload();
    expect(application.status).toBe('INTERVIEW');
    expect(application.interview_time.getTime()).toBe(time.getTime());
  });

  describe('người phỏng vấn đã có ca 09:00 – 10:00', () => {
    let interviewer;
    beforeAll(async () => {
      interviewer = await createInterviewer();
      const { application } = await newApplication();
      expect((await schedule(application.id, interviewer, vnTime(4, '09:00'))).status).toBe(200);
    });

    test.each([
      ['trùng hoàn toàn', '09:00', 60, 409],
      ['đè lên nửa đầu', '08:30', 60, 409],
      ['đè lên nửa sau', '09:30', 60, 409],
      ['nằm lọt bên trong', '09:15', 15, 409],
      ['bao trùm cả ca', '08:00', 180, 409],
      ['ngay trước, vừa khít', '08:00', 60, 200],
      ['ngay sau, vừa khít', '10:00', 60, 200],
    ])('%s (%s, %i phút) → %i', async (_name, hhmm, duration, expected) => {
      const { application } = await newApplication();
      const res = await schedule(application.id, interviewer, vnTime(4, hhmm), { interview_duration: duration });
      expect(res.status).toBe(expected);
      await application.reload();
      expect(application.status).toBe(expected === 409 ? 'PENDING' : 'INTERVIEW');
    });
  });

  test('cùng giờ nhưng người phỏng vấn khác và ứng viên khác thì đặt được', async () => {
    const time = vnTime(5, '09:00');
    const a = await newApplication();
    const b = await newApplication();
    expect((await schedule(a.application.id, await createInterviewer(), time)).status).toBe(200);
    expect((await schedule(b.application.id, await createInterviewer(), time)).status).toBe(200);
  });

  test('một ứng viên không thể có hai ca phỏng vấn trùng giờ dù khác người phỏng vấn', async () => {
    const candidate = await createCandidate();
    const a = await newApplication(candidate);
    const b = await newApplication(candidate);
    const time = vnTime(6, '14:00');
    expect((await schedule(a.application.id, await createInterviewer(), time)).status).toBe(200);
    const res = await schedule(b.application.id, await createInterviewer(), vnTime(6, '14:30'));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/Ứng viên này đã có một lịch phỏng vấn khác/);
  });

  test('ngoài giờ rảnh người phỏng vấn đã đặt → 409, trong giờ rảnh → 200', async () => {
    const day = vnDate(vnTime(7, '09:00'));
    const interviewer = await createInterviewer({ availability: { weekly: {}, dates: { [day]: ['09:00', '09:30'] } } });
    const { application } = await newApplication();
    expect((await schedule(application.id, interviewer, vnTime(7, '13:00'))).status).toBe(409);
    expect((await schedule(application.id, interviewer, vnTime(7, '09:30'))).status).toBe(409); // kéo dài quá khung
    expect((await schedule(application.id, interviewer, vnTime(7, '09:00'))).status).toBe(200);
  });

  test('sửa link họp mà giữ nguyên giờ thì không bị tính là trùng với chính nó', async () => {
    const interviewer = await createInterviewer();
    const { application } = await newApplication();
    const time = vnTime(8, '09:00');
    await schedule(application.id, interviewer, time);
    const res = await schedule(application.id, interviewer, time, { meet_url: 'https://zoom.us/j/1' });
    expect(res.status).toBe(200);
    await application.reload();
    expect(application.meet_url).toBe('https://zoom.us/j/1');
  });

  test('thời gian trong quá khứ → 400', async () => {
    const { application } = await newApplication();
    expect((await schedule(application.id, await createInterviewer(), vnTime(-1, '09:00'))).status).toBe(400);
  });

  test('thiếu link họp → 422; người phỏng vấn không tồn tại → 404', async () => {
    const { application } = await newApplication();
    const interviewer = await createInterviewer();
    expect((await schedule(application.id, interviewer, vnTime(9, '09:00'), { meet_url: '' })).status).toBe(422);
    const ghost = { id: '00000000-0000-4000-8000-000000000000' };
    expect((await schedule(application.id, ghost, vnTime(9, '09:00'))).status).toBe(404);
  });

  test('không cho chuyển sang Phỏng vấn mà bỏ qua bước đặt lịch', async () => {
    const { application } = await newApplication();
    const res = await api(admin.token).put(`/api/admin/project-applications/${application.id}/status`, { status: 'INTERVIEW' });
    expect(res.status).toBe(400);
  });
});

describe('Ứng viên tự chọn giờ phỏng vấn', () => {
  const pick = (c, applicationId, time) =>
    api(c.token).put(`/api/candidates/project-applications/${applicationId}/interview-response`, { response: 'SELF_SCHEDULED', interview_time: time.toISOString() });

  test('chọn giờ trống thì chốt được, chọn giờ người phỏng vấn đã bận thì bị chặn', async () => {
    const interviewer = await createInterviewer();
    const busy = await newApplication();
    await schedule(busy.application.id, interviewer, vnTime(10, '09:00'));

    const { application, candidate } = await newApplication();
    expect((await schedule(application.id, interviewer, null, { allow_self_schedule: true })).status).toBe(200);

    const slots = await api(candidate.token).get(`/api/candidates/project-applications/${application.id}/interview-slots`);
    expect(slots.status).toBe(200);
    expect(slots.body.data.busy_slots).toHaveLength(1);

    expect((await pick(candidate, application.id, vnTime(10, '09:30'))).status).toBe(409);
    expect((await pick(candidate, application.id, vnTime(10, '10:00'))).status).toBe(200);
    await application.reload();
    expect(application.interview_response).toBe('CONFIRMED');
  });

  test('chọn ngoài giờ rảnh → 409, chọn giờ đã qua → 400', async () => {
    const day = vnDate(vnTime(11, '09:00'));
    const interviewer = await createInterviewer({ availability: { weekly: {}, dates: { [day]: ['09:00', '09:30'] } } });
    const { application, candidate } = await newApplication();
    await schedule(application.id, interviewer, null, { allow_self_schedule: true });
    expect((await pick(candidate, application.id, vnTime(11, '15:00'))).status).toBe(409);
    expect((await pick(candidate, application.id, vnTime(-2, '09:00'))).status).toBe(400);
  });

  test('không trả lời được lịch của ứng viên khác', async () => {
    const { application } = await newApplication();
    await schedule(application.id, await createInterviewer(), vnTime(12, '09:00'));
    const stranger = await createCandidate();
    expect((await pick(stranger, application.id, vnTime(12, '13:00'))).status).toBe(404);
  });

  test('xin dời lịch phải kèm lý do', async () => {
    const { application, candidate } = await newApplication();
    await schedule(application.id, await createInterviewer(), vnTime(13, '09:00'));
    const url = `/api/candidates/project-applications/${application.id}/interview-response`;
    expect((await api(candidate.token).put(url, { response: 'RESCHEDULE_REQUESTED' })).status).toBe(400);
    expect((await api(candidate.token).put(url, { response: 'RESCHEDULE_REQUESTED', note: 'Trùng lịch thi' })).status).toBe(200);
    await application.reload();
    expect(application.interview_response).toBe('RESCHEDULE_REQUESTED');
  });
});

describe('Cổng của người phỏng vấn (đường dẫn riêng, không cần đăng nhập)', () => {
  async function interviewed() {
    const interviewer = await createInterviewer();
    const ctx = await newApplication();
    await schedule(ctx.application.id, interviewer, vnTime(20, '09:00'));
    return { ...ctx, interviewer };
  }
  const evaluate = (interviewer, application, body) =>
    api().post(`/api/project-jobs/interviewer-portal/${interviewer.share_token}/applications/${application.id}/evaluate`, body);

  test('đường dẫn sai → 404, đúng → xem được lịch của mình', async () => {
    const { interviewer } = await interviewed();
    expect((await api().get('/api/project-jobs/interviewer-portal/khong-ton-tai')).status).toBe(404);
    expect((await api().get(`/api/project-jobs/interviewer-portal/${interviewer.share_token}`)).status).toBe(200);
  });

  test('chấm Đạt thì ứng viên trúng tuyển và vào Workspace của dự án', async () => {
    const { interviewer, application, workspace, candidate } = await interviewed();
    expect((await evaluate(interviewer, application, { result: 'PASS', criteria_scores: SCORES })).status).toBe(200);
    await application.reload();
    expect(application.status).toBe('ACCEPTED');
    expect(Number(application.interview_score)).toBeCloseTo(7.6);
    expect(await db.WorkspaceMember.count({ where: { workspace_id: workspace.id, candidate_profile_id: candidate.profile.id, status: 'ACTIVE' } })).toBe(1);
  });

  test('chấm Không đạt thì hồ sơ bị từ chối và không vào Workspace', async () => {
    const { interviewer, application, workspace } = await interviewed();
    await evaluate(interviewer, application, { result: 'REJECT', criteria_scores: SCORES });
    await application.reload();
    expect(application.status).toBe('REJECTED');
    expect(await db.WorkspaceMember.count({ where: { workspace_id: workspace.id } })).toBe(0);
  });

  test('thiếu điểm hoặc điểm ngoài 1–10 → 400; người phỏng vấn khác → 403', async () => {
    const { interviewer, application } = await interviewed();
    expect((await evaluate(interviewer, application, { result: 'PASS', criteria_scores: { ...SCORES, technical: 11 } })).status).toBe(400);
    expect((await evaluate(interviewer, application, { result: 'PASS', criteria_scores: {} })).status).toBe(400);
    expect((await evaluate(await createInterviewer(), application, { result: 'PASS', criteria_scores: SCORES })).status).toBe(403);
  });

  test('tự cập nhật được giờ rảnh', async () => {
    const interviewer = await createInterviewer();
    const res = await api().put(`/api/project-jobs/interviewer-portal/${interviewer.share_token}/availability`, { availability: { weekly: { 1: ['08:00'] } } });
    expect(res.status).toBe(200);
    await interviewer.reload();
    expect(interviewer.availability.weekly[1]).toEqual(['08:00']);
  });
});

describe('Nhắc lịch phỏng vấn', () => {
  test('nhắc ca sắp diễn ra đúng một lần', async () => {
    const { application, candidate } = await newApplication();
    const interviewer = await createInterviewer();
    await schedule(application.id, interviewer, new Date(Date.now() + 30 * 60000));
    const { sendInterviewReminders } = require('../../src/utils/interviewMailer');
    expect(await sendInterviewReminders()).toBeGreaterThanOrEqual(1);
    expect(await sendInterviewReminders()).toBe(0);
    expect(await db.Notification.count({ where: { user_id: candidate.user.id, title: { [Op.like]: 'Nhắc lịch phỏng vấn%' } } })).toBe(1);
  });
});

describe('Quản lý người phỏng vấn', () => {
  test('tạo, chặn trùng tên, chặn email sai, đổi đường dẫn chia sẻ, xóa', async () => {
    const http = api(admin.token);
    const body = { name: `PV ${Date.now()}`, email: 'pv@test.local' };
    const created = await http.post('/api/admin/interviewers', body);
    expect(created.status).toBe(201);
    expect((await http.post('/api/admin/interviewers', body)).status).toBe(409);
    expect((await http.post('/api/admin/interviewers', { name: 'PV khác', email: 'sai-email' })).status).toBe(400);

    const { id } = created.body.data;
    const before = (await db.Interviewer.findByPk(id)).share_token;
    expect((await http.post(`/api/admin/interviewers/${id}/regenerate-token`)).status).toBe(200);
    expect((await db.Interviewer.findByPk(id)).share_token).not.toBe(before);
    expect((await http.put(`/api/admin/interviewers/${id}`, { ...body, title: 'Tech Lead' })).status).toBe(200);
    expect((await http.delete(`/api/admin/interviewers/${id}`)).status).toBe(200);
    expect((await http.get('/api/admin/interviewers')).status).toBe(200);
    expect((await http.get('/api/admin/interviews')).status).toBe(200);
  });
});
