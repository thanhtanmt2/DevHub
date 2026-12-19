// Đề xuất việc làm bằng mô hình lai: điểm tính từ hồ sơ của ứng viên, có lý do đi kèm
const { db, api, uid, createCandidate, createEmployer, createProject } = require('../helpers/factory');

const skillByName = async (name) => (await db.Skill.findOrCreate({ where: { name } }))[0];

async function postJob({ title, description, experience, skills = [] }) {
  const { company, user } = await createEmployer();
  const job = await db.JobPost.create({
    title, description, requirements: description, experience, company_id: company.id, created_by_user_id: user.id,
    post_type: 'PARTNER', work_type: 'FULL_TIME', location: 'TP. Hồ Chí Minh', status: 'OPEN', posted_at: new Date(), approved_at: new Date(),
  });
  for (const name of skills) await db.JobPostSkill.create({ job_post_id: job.id, skill_id: (await skillByName(name)).id });
  return job;
}

const FRONTEND = { title: 'Frontend Developer', description: 'Build web UI with React, JavaScript, HTML, CSS', skills: ['React', 'JavaScript'] };

let frontendDev, jobs;
beforeAll(async () => {
  frontendDev = await createCandidate({}, { professional_title: 'Frontend Developer', introduction: 'React, JavaScript, HTML, CSS web developer' });
  const candidate_profile_id = frontendDev.profile.id;
  for (const name of ['React', 'JavaScript']) await db.CandidateSkill.create({ candidate_profile_id, skill_id: (await skillByName(name)).id });
  await db.Experience.create({
    candidate_profile_id, type: 'COMPANY', job_title: 'Frontend Intern', company_name: 'ABC',
    start_date: new Date(Date.now() - 365 * 86400000), description: 'React JavaScript',
  });
  jobs = {
    junior: await postJob({ ...FRONTEND, experience: 'Y1_2' }),
    senior: await postJob({ ...FRONTEND, experience: 'OVER_5' }),
    java: await postJob({ title: 'Java Backend Developer', description: 'Java, Spring Boot, microservices, Oracle', experience: 'Y1_2', skills: ['Java', 'Spring Boot'] }),
  };
});

const match = async (token, job) => (await api(token).get(`/api/jobs/${job.id}`)).body.data.ai_match;

describe('Đề xuất việc làm', () => {
  test('khách chưa đăng nhập không có điểm phù hợp', async () => {
    expect(await match(undefined, jobs.junior)).toBeFalsy();
  });

  test('việc đúng nghề có điểm cao hơn việc khác nghề, kèm lý do', async () => {
    const good = await match(frontendDev.token, jobs.junior);
    const bad = await match(frontendDev.token, jobs.java);
    expect(good.percent).toBeGreaterThan(bad.percent);
    expect(good.matched_skills).toEqual(expect.arrayContaining(['React', 'JavaScript']));
    expect(good.reasons.length).toBeGreaterThan(0);
  });

  test('biết JavaScript không được tính là biết Java', async () => {
    const m = await match(frontendDev.token, jobs.java);
    expect(m.matched_skills).not.toContain('Java');
    expect(m.missing_skills).toContain('Java');
  });

  test('cùng một việc, yêu cầu nhiều năm hơn kinh nghiệm hiện có thì điểm thấp hơn', async () => {
    const junior = await match(frontendDev.token, jobs.junior);
    const senior = await match(frontendDev.token, jobs.senior);
    expect(senior.percent).toBeLessThan(junior.percent);
    expect(senior.reasons.join(' ')).toMatch(/thấp hơn mức yêu cầu/);
  });

  test('danh sách sắp theo độ phù hợp giảm dần', async () => {
    const res = await api(frontendDev.token).get('/api/jobs?sort=ai_match');
    const scores = res.body.data.map((j) => j.ai_match?.percent ?? -1);
    expect(scores.length).toBeGreaterThanOrEqual(3);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  test('trang chủ và danh sách dự án mở được với cả khách lẫn ứng viên', async () => {
    await createProject({ jobAttrs: { title: `Frontend ${uid()}`, requirements: 'React JavaScript' } });
    for (const token of [undefined, frontendDev.token]) {
      for (const url of ['/api/home/recommended-jobs', '/api/home/recommended-projects', '/api/home/overview', '/api/project-jobs?sort=ai_match']) {
        expect((await api(token).get(url)).status).toBe(200);
      }
    }
  });
});
