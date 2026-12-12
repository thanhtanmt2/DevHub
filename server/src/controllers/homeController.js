const { Op } = require('sequelize');
const { sequelize, JobPost, Skill, Company, CandidateProfile, Application, ProjectJob, Project, ProjectApplication } = require('../models');
const { CATEGORIES } = require('../utils/jobMatch');
const { getAiCandidateContext, scoreJobByAi } = require('../utils/aiJobMatch');

const AI_MIN_MATCH_PERCENT = 42;

// Tin tuyển dụng đang mở và còn hạn nộp hồ sơ
const OPEN_JOB = "j.status = 'OPEN' AND (j.deadline IS NULL OR j.deadline >= NOW())";
const openJobWhere = () => ({
  status: 'OPEN',
  [Op.and]: [{ [Op.or]: [{ deadline: null }, { deadline: { [Op.gte]: new Date() } }] }],
});
const skillNamesSql = (names) => names.map((n) => sequelize.escape(n)).join(',');

// GET /api/home/overview — số liệu, lĩnh vực và doanh nghiệp tiêu biểu cho trang chủ (công khai)
exports.getOverview = async (req, res, next) => {
  try {
    const one = async (sql) => Number((await sequelize.query(sql, { type: 'SELECT' }))[0].c);
    const [openJobs, companies, projectJobs, candidates, catCounts, topCompanies, topSkills] = await Promise.all([
      one(`SELECT COUNT(*)::int AS c FROM job_posts j WHERE ${OPEN_JOB}`),
      one("SELECT COUNT(*)::int AS c FROM companies WHERE verification_status = 'VERIFIED'"),
      one("SELECT COUNT(*)::int AS c FROM project_jobs WHERE status = 'OPEN' AND (deadline IS NULL OR deadline >= NOW())"),
      one("SELECT COUNT(*)::int AS c FROM candidate_profiles cp JOIN users u ON u.id = cp.user_id WHERE u.status = 'ACTIVE'"),
      Promise.all(CATEGORIES.map((c) => sequelize.query(
        `SELECT COUNT(DISTINCT j.id)::int AS c FROM job_posts j
           JOIN job_post_skills js ON js.job_post_id = j.id JOIN skills s ON s.id = js.skill_id
          WHERE ${OPEN_JOB} AND s.name IN (${skillNamesSql(c.skills)})`,
        { type: 'SELECT' }
      ))),
      sequelize.query(
        `SELECT c.id, c.name, c.logo_url, c.address, COUNT(j.id)::int AS open_jobs
           FROM companies c JOIN job_posts j ON j.company_id = c.id AND ${OPEN_JOB}
          WHERE c.verification_status = 'VERIFIED'
          GROUP BY c.id ORDER BY open_jobs DESC, c.created_at ASC LIMIT 12`,
        { type: 'SELECT' }
      ),
      // Kỹ năng được yêu cầu nhiều nhất trong các tin đang mở (gợi ý tìm kiếm nhanh)
      sequelize.query(
        `SELECT s.id, s.name, COUNT(DISTINCT j.id)::int AS count
           FROM skills s JOIN job_post_skills js ON js.skill_id = s.id JOIN job_posts j ON j.id = js.job_post_id AND ${OPEN_JOB}
          WHERE s.status = 'ACTIVE' GROUP BY s.id ORDER BY count DESC, s.name ASC LIMIT 8`,
        { type: 'SELECT' }
      ),
    ]);
    res.json({
      success: true,
      data: {
        stats: { open_jobs: openJobs, companies, project_jobs: projectJobs, candidates },
        top_skills: topSkills,
        categories: CATEGORIES.map((c, i) => ({ key: c.key, label: c.label, count: Number(catCounts[i][0].c) })),
        companies: topCompanies.map((c) => ({
          id: c.id, name: c.name, logo_url: c.logo_url, open_jobs: c.open_jobs,
          city: (c.address || '').split(',').pop().trim() || null,
        })),
      },
    });
  } catch (error) { next(error); }
};

// GET /api/home/recommended-jobs?category=&limit= — việc làm đề xuất
//  - Ứng viên có hồ sơ: xếp hạng bằng mô hình Machine Learning tự huấn luyện (aiJobMatch.js), trả về kèm `ai_match`
//  - Khách / chưa có hồ sơ / không đủ tin đạt ngưỡng: bổ sung bằng tin nổi bật (không có `ai_match`)
exports.getRecommendedJobs = async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 9, 1), 24);
    const category = CATEGORIES.find((c) => c.key === req.query.category);
    const where = openJobWhere();
    if (category) {
      where[Op.and].push(sequelize.literal(
        `"JobPost"."id" IN (SELECT js.job_post_id FROM job_post_skills js JOIN skills s ON s.id = js.skill_id WHERE s.name IN (${skillNamesSql(category.skills)}))`
      ));
    }
    const include = [
      { model: Skill, through: { attributes: [] }, attributes: ['id', 'name'] },
      { model: Company, attributes: ['id', 'name', 'logo_url', 'address'] },
    ];

    const featuredQuery = (extraWhere = [], n = limit) => JobPost.findAll({
      where: { ...where, [Op.and]: [...where[Op.and], ...extraWhere] },
      include,
      order: [['view_count', 'DESC'], ['posted_at', 'DESC']],
      limit: n,
    });

    const aiCtx = await getAiCandidateContext(req);
    if (!aiCtx) {
      const rows = await featuredQuery();
      return res.json({ success: true, data: rows, personalized: false, matched_count: 0 });
    }

    // Loại các tin đã ứng tuyển
    const profileRow = await CandidateProfile.findOne({ where: { user_id: req.user.id }, attributes: ['id'] });
    const applied = (await Application.findAll({ where: { candidate_profile_id: profileRow.id }, attributes: ['job_post_id'], raw: true })).map((a) => a.job_post_id);
    const notApplied = applied.length ? [{ id: { [Op.notIn]: applied } }] : [];
    const pool = await JobPost.findAll({
      where: { ...where, [Op.and]: [...where[Op.and], ...notApplied] },
      include,
      order: [['posted_at', 'DESC']],
      limit: 120,
    });

    const city = (aiCtx.address || '').trim().toLowerCase();
    const scored = pool.map((job) => {
      const json = job.toJSON();
      const ai_match = scoreJobByAi({ ...json, skills: json.Skills || [] }, aiCtx);
      const days = json.posted_at ? (Date.now() - new Date(json.posted_at).getTime()) / 86400000 : 30;
      const recency = Math.max(0, 6 - days / 5); // tin càng mới càng được cộng điểm (tối đa 3 sau khi nhân 0.5)
      const place = `${json.location || ''} ${json.work_address || ''}`.toLowerCase();
      const nearby = city && place && (place.includes(city) || city.includes((json.location || '').toLowerCase())) ? 6
        : /toàn quốc/.test(place) || json.work_type === 'REMOTE' ? 3 : 0;
      return { json, ai_match, score: ai_match.percent + recency * 0.5 + nearby * 0.5 };
    });

    const hits = scored.filter((s) => s.ai_match.percent >= AI_MIN_MATCH_PERCENT)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => ({ ...s.json, ai_match: s.ai_match }));

    let data = hits;
    if (hits.length < limit) {
      const exclude = [...applied, ...hits.map((h) => h.id)];
      const fill = await featuredQuery(exclude.length ? [{ id: { [Op.notIn]: exclude } }] : [], limit - hits.length);
      data = [...hits, ...fill.map((j) => j.toJSON())];
    }
    res.json({ success: true, data, personalized: hits.length > 0, matched_count: hits.length });
  } catch (error) { next(error); }
};

// GET /api/home/recommended-projects?limit= — dự án thời vụ đề xuất
//  - Ứng viên có hồ sơ: xếp hạng bằng mô hình Machine Learning (aiJobMatch.js), bỏ các vị trí đã nộp; thiếu thì bổ sung bằng dự án mới nhất
//  - Khách / chưa có hồ sơ: dự án mới nhất
exports.getRecommendedProjects = async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 3, 1), 12);
    const where = openJobWhere();
    const include = [
      { model: Project, attributes: ['id', 'name', 'description', 'status'] },
      { model: Skill, through: { attributes: [] }, attributes: ['id', 'name'] },
    ];
    const newest = (extraWhere = [], n = limit) => ProjectJob.findAll({
      where: { ...where, [Op.and]: [...where[Op.and], ...extraWhere] }, include, order: [['created_at', 'DESC']], limit: n,
    });

    const aiCtx = await getAiCandidateContext(req);
    if (!aiCtx) return res.json({ success: true, data: await newest(), personalized: false, matched_count: 0 });

    const profileRow = await CandidateProfile.findOne({ where: { user_id: req.user.id }, attributes: ['id'] });
    const applied = (await ProjectApplication.findAll({ where: { candidate_profile_id: profileRow.id }, attributes: ['project_job_id'], raw: true })).map((a) => a.project_job_id);
    const notApplied = applied.length ? [{ id: { [Op.notIn]: applied } }] : [];
    const pool = await ProjectJob.findAll({ where: { ...where, [Op.and]: [...where[Op.and], ...notApplied] }, include, order: [['created_at', 'DESC']], limit: 120 });

    const hits = pool
      .map((job) => { const json = job.toJSON(); return { ...json, ai_match: scoreJobByAi({ ...json, skills: json.Skills || [] }, aiCtx) }; })
      .filter((j) => j.ai_match.percent >= AI_MIN_MATCH_PERCENT)
      .sort((a, b) => b.ai_match.percent - a.ai_match.percent)
      .slice(0, limit);

    let data = hits;
    if (hits.length < limit) {
      const exclude = [...applied, ...hits.map((h) => h.id)];
      const fill = await newest(exclude.length ? [{ id: { [Op.notIn]: exclude } }] : [], limit - hits.length);
      data = [...hits, ...fill.map((j) => j.toJSON())];
    }
    res.json({ success: true, data, personalized: hits.length > 0, matched_count: hits.length });
  } catch (error) { next(error); }
};

exports.CATEGORIES = CATEGORIES;
