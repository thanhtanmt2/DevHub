const { Op } = require('sequelize');
const { v4: uuidv4 } = require('uuid');
const { sequelize } = require('../models');
const { 
  Project, ProjectJob, ProjectJobSkill, Skill, 
  ProjectApplication, Interviewer, CandidateProfile, User, CandidateSkill,
  CandidateEvaluation, WorkspaceMember, Workspace, Experience,
} = require('../models');
const AppError = require('../utils/AppError');
const { getCandidateSignals, scoreJobs, loadJobSkills } = require('../utils/jobMatch');
const { getAiCandidateContext, scoreJobByAi, scoreJobsByAi } = require('../utils/aiJobMatch');
const sendEmail = require('../utils/sendEmail');
const { escapeHtml, safeHref } = require('../utils/escapeHtml');
const { logActivity } = require('../utils/activityLogger');
const { createNotification, notifyAdmins } = require('./notificationController');
const { notifyInterviewer, isValidEmail, normalizeEmail } = require('../utils/interviewMailer');
const { normalizeAvailability, assertWithinAvailability } = require('../utils/interviewAvailability');

// Bộ 5 tiêu chí chuẩn đánh giá phỏng vấn ứng viên dự án IT (thang điểm 1–10)
const INTERVIEW_CRITERIA = [
  { key: 'technical', label: 'Kỹ năng chuyên môn (Technical)', desc: 'Kiến thức nền tảng, công nghệ và kỹ năng lập trình theo yêu cầu vị trí' },
  { key: 'problem_solving', label: 'Tư duy giải quyết vấn đề', desc: 'Khả năng phân tích bài toán, xử lý tình huống và tối ưu giải pháp' },
  { key: 'experience', label: 'Kinh nghiệm thực tế', desc: 'Kinh nghiệm làm dự án thực tế và khả năng bắt nhịp công việc' },
  { key: 'communication', label: 'Giao tiếp & Thái độ làm việc', desc: 'Khả năng trình bày, phối hợp nhóm (teamwork) và tinh thần trách nhiệm' },
  { key: 'culture_fit', label: 'Độ phù hợp với dự án', desc: 'Sự phù hợp với tiến độ, phạm vi công việc và cam kết thời gian' },
];
const NO_INTERVIEWER_MESSAGE = 'Lịch phỏng vấn chưa được thiết lập đầy đủ (chưa có người phỏng vấn). Vui lòng chờ Ban quản lý dự án gửi lại lịch.';

// Các trường vị trí dự án mà Admin được nhập
const PROJECT_JOB_FIELDS = [
  'title', 'description', 'requirements', 'benefits', 'budget', 'quantity', 'deadline',
  'experience',
];
// Mỗi vị trí tuyển phải nêu rõ thù lao (không còn ngân sách chung của dự án). Dưới mức này hệ thống cũng không tạo được khoản thanh toán.
const MIN_POSITION_PAY = 1000;
const assertPositionPay = (budget) => {
  const n = Number(budget);
  if (!Number.isFinite(n) || n < MIN_POSITION_PAY) throw new AppError(`Hãy nhập thù lao cho vị trí này (tối thiểu ${MIN_POSITION_PAY.toLocaleString('vi-VN')}đ)`, 400);
};
const pickProjectJobFields = (body) => {
  const out = {};
  for (const f of PROJECT_JOB_FIELDS) {
    if (body[f] === undefined) continue;
    const blank = typeof body[f] === 'string' && body[f].trim() === '';
    out[f] = blank && f !== 'title' ? null : body[f];
  }
  return out;
};

// GET /api/project-jobs — Public listing of project jobs
exports.getProjectJobs = async (req, res, next) => {
  try {
    const { keyword, skill_id, experience, sort = 'newest', page = 1, limit = 10 } = req.query;
    // Vị trí đã hết hạn nộp hồ sơ thì không hiển thị nữa (vẫn mở được bằng đường link trực tiếp)
    const where = {
      status: 'OPEN',
      [Op.and]: [{ [Op.or]: [{ deadline: null }, { deadline: { [Op.gte]: new Date() } }] }],
    };

    if (keyword) {
      where[Op.or] = [
        { title: { [Op.iLike]: `%${keyword}%` } },
        { description: { [Op.iLike]: `%${keyword}%` } },
        { requirements: { [Op.iLike]: `%${keyword}%` } },
      ];
    }
    if (experience) where.experience = experience;

    const offset = (parseInt(page) - 1) * parseInt(limit);
    const include = [
      {
        model: Project,
        attributes: ['id', 'name', 'description', 'status', 'start_date', 'expected_end_date']
      },
      {
        model: Skill,
        through: { attributes: [] },
        attributes: ['id', 'name']
      }
    ];

    if (skill_id) {
      include[1].where = { id: skill_id };
      include[1].required = true;
    }

    // Ứng viên có hồ sơ (kỹ năng / kinh nghiệm / dự án): chấm độ phù hợp từng vị trí, cho phép sort=match ("Phù hợp với bạn") hoặc sort=ai_match ("Đề xuất AI")
    const sig = await getCandidateSignals(req);
    const aiCtx = await getAiCandidateContext(req);
    const personalized = !!(sig || aiCtx);

    let count; let rows; let matches = null; let aiMatches = null;
    if (sort === 'match' && sig) {
      const pool = await ProjectJob.findAll({
        where: skill_id
          ? { ...where, [Op.and]: [...(where[Op.and] || []), { id: { [Op.in]: sequelize.literal(`(SELECT project_job_id FROM project_job_skills WHERE skill_id = ${sequelize.escape(skill_id)})`) } }] }
          : where,
        attributes: ['id', 'title', 'created_at'],
        raw: true,
      });
      const skillsMap = await loadJobSkills(pool.map((j) => j.id), 'project');
      const all = scoreJobs(pool, skillsMap, sig);
      const ranked = pool.sort((a, b) => (all.get(b.id).percent - all.get(a.id).percent) || (new Date(b.created_at) - new Date(a.created_at)));
      count = ranked.length;
      const pageIds = ranked.slice(offset, offset + parseInt(limit)).map((j) => j.id);
      const pageRows = await ProjectJob.findAll({ where: { id: pageIds }, include: [include[0], { ...include[1], where: undefined, required: false }] });
      const byId = new Map(pageRows.map((r) => [r.id, r]));
      rows = pageIds.map((id) => byId.get(id)).filter(Boolean);
      matches = all;
      if (aiCtx) aiMatches = scoreJobsByAi(rows.map((r) => r.toJSON()), skillsMap, aiCtx);
    } else if (sort === 'ai_match' && aiCtx) {
      const pool = await ProjectJob.findAll({
        where: skill_id
          ? { ...where, [Op.and]: [...(where[Op.and] || []), { id: { [Op.in]: sequelize.literal(`(SELECT project_job_id FROM project_job_skills WHERE skill_id = ${sequelize.escape(skill_id)})`) } }] }
          : where,
        include: [{ model: Project, attributes: ['id', 'name', 'description'] }],
        attributes: ['id', 'title', 'description', 'requirements', 'experience', 'created_at'],
      });
      const plainPool = pool.map((r) => r.toJSON());
      const skillsMap = await loadJobSkills(plainPool.map((j) => j.id), 'project');
      const allAi = scoreJobsByAi(plainPool, skillsMap, aiCtx);
      const ranked = plainPool.sort((a, b) => (allAi.get(b.id).percent - allAi.get(a.id).percent) || (new Date(b.created_at) - new Date(a.created_at)));
      count = ranked.length;
      const pageIds = ranked.slice(offset, offset + parseInt(limit)).map((j) => j.id);
      const pageRows = await ProjectJob.findAll({ where: { id: pageIds }, include: [include[0], { ...include[1], where: undefined, required: false }] });
      const byId = new Map(pageRows.map((r) => [r.id, r]));
      rows = pageIds.map((id) => byId.get(id)).filter(Boolean);
      aiMatches = allAi;
      if (sig) matches = scoreJobs(plainPool, skillsMap, sig);
    } else {
      ({ count, rows } = await ProjectJob.findAndCountAll({
        where,
        include,
        limit: parseInt(limit),
        offset,
        order: [
          ...(sort === 'deadline' ? [[sequelize.literal('"ProjectJob"."deadline" ASC NULLS LAST')]]
            : sort === 'budget' ? [[sequelize.literal('"ProjectJob"."budget" DESC NULLS LAST')]] : []),
          ['created_at', 'DESC'],
        ],
        distinct: true,
      }));
      if (personalized) {
        const skillsMap = await loadJobSkills(rows.map((r) => r.id), 'project');
        const plainRows = rows.map((r) => r.toJSON());
        if (sig) matches = scoreJobs(plainRows, skillsMap, sig);
        if (aiCtx) aiMatches = scoreJobsByAi(plainRows, skillsMap, aiCtx);
      }
    }

    const data = (matches || aiMatches)
      ? rows.map((r) => ({
          ...r.toJSON(),
          ...(matches ? { match: matches.get(r.id) } : {}),
          ...(aiMatches ? { ai_match: aiMatches.get(r.id) } : {}),
        }))
      : rows;

    res.json({
      success: true,
      data,
      personalized,
      pagination: {
        total: count,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(count / parseInt(limit)),
      }
    });
  } catch (error) { next(error); }
};

// GET /api/project-jobs/:id — Public detail
exports.getProjectJobById = async (req, res, next) => {
  try {
    const job = await ProjectJob.findByPk(req.params.id, {
      include: [
        {
          model: Project,
          attributes: ['id', 'name', 'description', 'status', 'start_date', 'expected_end_date']
        },
        {
          model: Skill,
          through: { attributes: [] },
          attributes: ['id', 'name']
        }
      ]
    });
    if (!job) throw new AppError('Không tìm thấy vị trí dự án', 404);
    const aiCtx = await getAiCandidateContext(req);
    if (aiCtx) {
      const json = job.toJSON();
      json.ai_match = scoreJobByAi({ ...json, skills: json.Skills || [] }, aiCtx);
      return res.json({ success: true, data: json });
    }
    res.json({ success: true, data: job });
  } catch (error) { next(error); }
};

// POST /api/project-jobs/:id/apply — Candidate applies to a project job
exports.applyProjectJob = async (req, res, next) => {
  try {
    const { cover_letter, cv_url } = req.body;
    const projectJob = await ProjectJob.findByPk(req.params.id);
    if (!projectJob || projectJob.status !== 'OPEN') {
      throw new AppError('Vị trí dự án này không khả dụng hoặc đã đóng', 400);
    }
    if (projectJob.deadline && new Date(projectJob.deadline) < new Date()) {
      throw new AppError('Vị trí dự án này đã hết hạn nộp hồ sơ', 400);
    }

    const candidateProfile = await CandidateProfile.findOne({ where: { user_id: req.user.id } });
    if (!candidateProfile) throw new AppError('Không tìm thấy hồ sơ ứng viên', 404);

    const existing = await ProjectApplication.findOne({
      where: {
        project_job_id: projectJob.id,
        candidate_profile_id: candidateProfile.id
      }
    });
    if (existing) throw new AppError('Bạn đã nộp đơn cho vị trí này rồi', 409);

    let application;
    try {
      application = await ProjectApplication.create({
        project_job_id: projectJob.id,
        candidate_profile_id: candidateProfile.id,
        cover_letter,
        cv_url,
        status: 'PENDING'
      });
    } catch (err) {
      // Hai yêu cầu gửi gần như cùng lúc (bấm đúp...): ràng buộc unique của DB chặn bản ghi thứ hai
      if (err.name === 'SequelizeUniqueConstraintError') throw new AppError('Bạn đã nộp đơn cho vị trí này rồi', 409);
      throw err;
    }

    await logActivity(req, {
      action: 'APPLICATION_SUBMITTED',
      entity_type: 'project_application',
      entity_id: application.id,
      entity_name: `Ứng tuyển vị trí ${projectJob.title}`,
      description: `Đã nộp đơn ứng tuyển cho vị trí "${projectJob.title}"`,
      metadata: { project_job_id: projectJob.id, project_id: projectJob.project_id },
    });

    // Admin có hồ sơ mới cần duyệt; ứng viên nhận xác nhận đã nộp
    await notifyAdmins({
      type: 'PROJECT_APPLICATION',
      title: 'Có ứng viên mới ứng tuyển dự án',
      message: `${req.user.full_name || 'Một ứng viên'} vừa ứng tuyển vị trí "${projectJob.title}".`,
      link: `/admin/projects/${projectJob.project_id}/jobs?job=${projectJob.id}`,
      metadata: { project_job_id: projectJob.id, project_id: projectJob.project_id, application_id: application.id },
    });
    await createNotification({
      user_id: req.user.id,
      type: 'APPLICATION_SUBMITTED',
      title: 'Đã nộp hồ sơ ứng tuyển dự án',
      message: `Hồ sơ của bạn cho vị trí "${projectJob.title}" đã được gửi. Bạn sẽ nhận thông báo khi Admin xem xét.`,
      link: '/candidate/applications',
      email: false,
      metadata: { project_job_id: projectJob.id, application_id: application.id },
    });

    res.status(201).json({ success: true, data: application, message: 'Ứng tuyển thành công' });
  } catch (error) { next(error); }
};

// GET /api/candidates/project-applications — Candidate view their project applications
exports.getMyProjectApplications = async (req, res, next) => {
  try {
    const candidateProfile = await CandidateProfile.findOne({ where: { user_id: req.user.id } });
    if (!candidateProfile) return res.json({ success: true, data: [] });

    const applications = await ProjectApplication.findAll({
      where: { candidate_profile_id: candidateProfile.id },
      include: [
        {
          model: ProjectJob,
          include: [{ model: Project, attributes: ['id', 'name'] }]
        },
        // Ứng viên rê chuột vào tên người phỏng vấn để xem chức danh và email liên hệ
        { model: Interviewer, attributes: ['id', 'name', 'title', 'email'] },
      ],
      order: [['applied_at', 'DESC']]
    });

    res.json({ success: true, data: applications });
  } catch (error) { next(error); }
};

// POST /api/admin/projects/:projectId/jobs — Admin adds a job position to project
exports.adminCreateProjectJob = async (req, res, next) => {
  try {
    const { skill_ids } = req.body;
    const fields = pickProjectJobFields(req.body);
    assertPositionPay(fields.budget);
    if (fields.deadline && new Date(fields.deadline) < new Date()) throw new AppError('Hạn nộp hồ sơ phải sau thời điểm hiện tại', 400);
    const project = await Project.findByPk(req.params.projectId);
    if (!project) throw new AppError('Không tìm thấy dự án', 404);

    const projectJob = await ProjectJob.create({
      ...fields,
      project_id: project.id,
      quantity: fields.quantity || 1,
      status: 'OPEN'
    });

    if (skill_ids && skill_ids.length > 0) {
      const skillsData = skill_ids.map(skill_id => ({ project_job_id: projectJob.id, skill_id }));
      await ProjectJobSkill.bulkCreate(skillsData, { ignoreDuplicates: true });
    }

    res.status(201).json({ success: true, data: projectJob });
  } catch (error) { next(error); }
};

// PUT /api/admin/project-jobs/:id — Admin sửa vị trí (kể cả gia hạn / đóng vị trí)
exports.adminUpdateProjectJob = async (req, res, next) => {
  try {
    const job = await ProjectJob.findByPk(req.params.id);
    if (!job) throw new AppError('Không tìm thấy vị trí dự án', 404);
    const { skill_ids, status } = req.body;
    const fields = pickProjectJobFields(req.body);
    if (fields.budget !== undefined) assertPositionPay(fields.budget);
    const oldDeadline = job.deadline ? job.deadline.toISOString() : '';
    if (fields.deadline !== undefined && String(fields.deadline ? new Date(fields.deadline).toISOString() : '') !== oldDeadline
        && fields.deadline && new Date(fields.deadline) < new Date()) {
      throw new AppError('Hạn nộp hồ sơ phải sau thời điểm hiện tại', 400);
    }
    if (status && ['OPEN', 'CLOSED'].includes(status)) fields.status = status;
    await job.update(fields);
    if (Array.isArray(skill_ids)) {
      await ProjectJobSkill.destroy({ where: { project_job_id: job.id } });
      if (skill_ids.length > 0) {
        await ProjectJobSkill.bulkCreate(skill_ids.map((skill_id) => ({ project_job_id: job.id, skill_id })), { ignoreDuplicates: true });
      }
    }
    res.json({ success: true, data: job, message: 'Đã cập nhật vị trí dự án' });
  } catch (error) { next(error); }
};

// GET /api/admin/projects/:projectId/jobs — Admin get all jobs of a project
exports.adminGetProjectJobs = async (req, res, next) => {
  try {
    const jobs = await ProjectJob.findAll({
      where: { project_id: req.params.projectId },
      include: [
        { model: Skill, through: { attributes: [] }, attributes: ['id', 'name'] },
        { 
          model: ProjectApplication, 
          as: 'apps',
          include: [{ 
            model: CandidateProfile, 
            attributes: ['id', 'professional_title', 'competency_score', 'github_url', 'portfolio_url', 'cv_url', 'cv_name', 'phone', 'address', 'avatar_url', 'introduction'],
            include: [
              { model: User, attributes: ['full_name', 'email'] },
              { 
                model: Skill, 
                through: { model: CandidateSkill, attributes: ['source'] }, 
                attributes: ['id', 'name'] 
              },
              { 
                model: WorkspaceMember,
                as: 'ws_members',
                attributes: ['id', 'status', 'joined_at'],
                include: [
                  { model: CandidateEvaluation, attributes: ['score', 'comment', 'evaluated_at'] },
                  { model: Workspace, attributes: ['id'], include: [{ model: Project, attributes: ['id', 'name'] }] }
                ],
                required: false
              }
            ]
          }] 
        }
      ],
      order: [['created_at', 'DESC']]
    });

    // Map short aliases back to standard frontend keys
    const mappedJobs = jobs.map(job => {
      const jobJson = job.toJSON();
      if (jobJson.apps) {
        jobJson.ProjectApplications = jobJson.apps.map(app => {
          if (app.CandidateProfile && app.CandidateProfile.ws_members) {
            app.CandidateProfile.WorkspaceMembers = app.CandidateProfile.ws_members;
            delete app.CandidateProfile.ws_members;
          }
          return app;
        });
        delete jobJson.apps;
      } else {
        jobJson.ProjectApplications = [];
      }
      return jobJson;
    });

    res.json({ success: true, data: mappedJobs });
  } catch (error) { next(error); }
};

// Dùng chung cho cả Admin duyệt trực tiếp và Người phỏng vấn chấm Đạt / Không đạt qua link share
async function applyProjectApplicationStatusChange(application, status, req) {
  await application.update({ status });

  // If ACCEPTED -> Automatically add candidate into project's Workspace!
  let workspaceLink = null;
  if (status === 'ACCEPTED') {
    const workspace = await Workspace.findOne({
      where: { project_id: application.ProjectJob.project_id },
    });

    if (workspace) {
      workspaceLink = `/candidate/workspaces/${workspace.id}`;
      const existingMember = await WorkspaceMember.findOne({
        where: {
          workspace_id: workspace.id,
          candidate_profile_id: application.candidate_profile_id,
        },
      });

      if (!existingMember) {
        await WorkspaceMember.create({
          workspace_id: workspace.id,
          candidate_profile_id: application.candidate_profile_id,
          project_job_id: application.project_job_id,
          status: 'ACTIVE',
          joined_at: new Date(),
        });
      } else if (existingMember.status !== 'ACTIVE') {
        await existingMember.update({
          status: 'ACTIVE',
          project_job_id: application.project_job_id,
          joined_at: new Date(),
        });
      }
    }
  }

  const cp = await CandidateProfile.findByPk(application.candidate_profile_id, {
    include: [{ model: User, attributes: ['id', 'full_name', 'email'] }],
  });
  const u = cp?.User;

  if (u) {
    await logActivity(req, {
      action: 'APPLICATION_STATUS_CHANGED',
      entity_type: 'project_application',
      entity_id: application.id,
      entity_name: application.ProjectJob?.title || 'Vị trí dự án',
      new_value: status,
      description: `Đơn ứng tuyển của ${u.full_name} đã chuyển sang trạng thái: ${status}`,
      metadata: { project_job_id: application.project_job_id, user_id: u.id },
      notify_user_ids: [u.id],
      notify_link: workspaceLink || '/candidate/applications',
      skip_email: ['ACCEPTED', 'REJECTED'].includes(status),
    });

    const candidateEmail = u.email;
    const candidateName = u.full_name;
    const positionName = application.ProjectJob?.title || 'Vị trí dự án';
    const projectName = application.ProjectJob?.Project?.name || 'Dự án nội bộ';

    if (candidateEmail && ['ACCEPTED', 'REJECTED'].includes(status)) {
      let subject = '';
      let titleHtml = '';
      let bodyHtml = '';

      if (status === 'ACCEPTED') {
        subject = `[DevHub] Chúc mừng! Bạn đã trúng tuyển dự án ${projectName}`;
        titleHtml = 'Chúc mừng bạn đã Trúng tuyển! 🎉';
        bodyHtml = `
          <p style="color: #374151; margin: 0 0 16px;">
            Chúng tôi vô cùng vui mừng thông báo rằng bạn đã <strong>chính thức được chọn</strong> vào vị trí <strong>${escapeHtml(positionName)}</strong> của dự án <strong>${escapeHtml(projectName)}</strong>.
          </p>
          <p style="color: #374151; margin: 0 0 16px;">
            Hệ thống đã tự động thêm bạn vào Không gian làm việc (Workspace) của dự án. 
            Bạn có thể truy cập vào DevHub ngay bây giờ để xem các nhiệm vụ (tasks) đầu tiên và bắt đầu làm việc cùng team.
          </p>
          <p style="color: #374151; margin: 0 0 16px;">
            Chào mừng bạn gia nhập đội ngũ!
          </p>
        `;
      } else if (status === 'REJECTED') {
        subject = `[DevHub] Cập nhật kết quả ứng tuyển dự án ${projectName}`;
        titleHtml = 'Cập nhật kết quả ứng tuyển';
        bodyHtml = `
          <p style="color: #374151; margin: 0 0 16px;">
            Cảm ơn bạn đã quan tâm và dành thời gian ứng tuyển vào vị trí <strong>${escapeHtml(positionName)}</strong> của dự án <strong>${escapeHtml(projectName)}</strong>.
          </p>
          <p style="color: #374151; margin: 0 0 16px;">
            Sau khi xem xét kỹ lưỡng hồ sơ và kết quả phỏng vấn, chúng tôi rất tiếc phải thông báo rằng bạn chưa phù hợp với yêu cầu hiện tại của dự án này.
          </p>
          <p style="color: #374151; margin: 0 0 16px;">
            DevHub vẫn còn rất nhiều dự án và cơ hội khác đang chờ đón bạn. Chúc bạn sẽ sớm tìm được một dự án phù hợp nhé!
          </p>
        `;
      }

      await sendEmail({
        to: candidateEmail,
        subject,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 20px; border-radius: 12px;">
            <div style="background: linear-gradient(135deg, #8b5cf6 0%, #d946ef 100%); padding: 24px; border-radius: 8px 8px 0 0; text-align: center;">
              <h1 style="color: white; margin: 0; font-size: 24px;">DevHub Internal</h1>
              <p style="color: rgba(255,255,255,0.85); margin: 6px 0 0; font-size: 14px;">Thông báo từ Ban quản lý dự án</p>
            </div>
            <div style="background: white; padding: 28px; border-radius: 0 0 8px 8px; border: 1px solid #e5e7eb; border-top: none;">
              <h2 style="color: #111827; margin: 0 0 20px; font-size: 18px;">${titleHtml}</h2>
              <p style="color: #374151; margin: 0 0 16px;">Xin chào <strong>${escapeHtml(candidateName)}</strong>,</p>
              
              ${bodyHtml}

              <div style="text-align: center; margin: 32px 0 16px;">
                <a href="${process.env.CLIENT_URL || 'http://localhost:5173'}${workspaceLink || '/candidate/applications'}" target="_blank"
                   style="display: inline-block; background: linear-gradient(135deg, #8b5cf6 0%, #d946ef 100%); color: white; padding: 12px 32px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 15px;">
                  ${workspaceLink ? 'Vào Không gian làm việc' : 'Xem chi tiết trên DevHub'}
                </a>
              </div>

              <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;">
              <p style="color: #9ca3af; font-size: 12px; margin: 0; text-align: center;">
                DevHub — Nền tảng kết nối ứng viên IT với các dự án thực tế<br>
                Email này được gửi tự động, vui lòng không trả lời.
              </p>
            </div>
          </div>
        `,
      }).catch((err) => console.error('Failed to send project status update email:', err));
    }
  }
}

// PUT /api/admin/project-applications/:id/status — Admin review application (auto-assign to Workspace on ACCEPTED)
exports.adminUpdateProjectApplicationStatus = async (req, res, next) => {
  try {
    const { status } = req.body; // ACCEPTED, REJECTED, REVIEWING
    // "Mời phỏng vấn" chỉ có được qua đặt lịch (POST .../schedule-interview): phải có người phỏng vấn, link họp và giờ
    if (status === 'INTERVIEW') {
      throw new AppError('Hãy đặt lịch phỏng vấn (chọn người phỏng vấn, link họp và thời gian) để mời ứng viên phỏng vấn', 400);
    }
    if (!['REVIEWING', 'ACCEPTED', 'REJECTED'].includes(status)) {
      throw new AppError('Trạng thái không hợp lệ', 400);
    }

    const application = await ProjectApplication.findByPk(req.params.id, {
      include: [
        { model: ProjectJob, include: [{ model: Project, attributes: ['id', 'name', 'status'] }] },
        { model: CandidateProfile, attributes: ['id'], include: [{ model: User, attributes: ['id', 'full_name', 'email'] }] },
      ],
    });
    if (!application) throw new AppError('Không tìm thấy hồ sơ ứng tuyển', 404);
    // Dự án đã kết thúc thì Workspace đã đóng: không nhận thêm ứng viên vào nữa
    if (status === 'ACCEPTED' && ['COMPLETED', 'CANCELLED'].includes(application.ProjectJob?.Project?.status)) {
      throw new AppError('Dự án này đã kết thúc nên không thể nhận thêm ứng viên', 400);
    }

    // Hồ sơ đã trúng tuyển (đã vào Workspace) thì khóa trạng thái
    if (application.status === 'ACCEPTED') {
      throw new AppError('Hồ sơ đã trúng tuyển nên không thể thay đổi trạng thái. Nếu muốn cho ứng viên rời dự án, hãy xóa ứng viên khỏi Workspace.', 400);
    }

    // Ca phỏng vấn chưa diễn ra mà hồ sơ đã được quyết định / trả về xét duyệt: báo người phỏng vấn không cần tham gia
    const cancelsUpcomingInterview =
      application.status === 'INTERVIEW' &&
      application.interviewer_id &&
      !application.interview_result &&
      (!application.interview_time || new Date(application.interview_time).getTime() > Date.now());
    const scheduledInterviewerId = application.interviewer_id;

    await applyProjectApplicationStatusChange(application, status, req);

    if (cancelsUpcomingInterview) {
      const interviewer = await Interviewer.findByPk(scheduledInterviewerId);
      notifyInterviewer('CANCELLED', { interviewer, application });
    }

    res.json({
      success: true, 
      data: application, 
      message: status === 'ACCEPTED' 
        ? 'Đã duyệt ứng viên và tự động thêm vào Không gian làm việc (Workspace)' 
        : 'Đã cập nhật trạng thái hồ sơ' 
    });
  } catch (error) { next(error); }
};

// Helper dùng chung kiểm tra chống trùng lịch phỏng vấn cho Người phỏng vấn và Ứng viên
async function assertNoInterviewConflict({
  applicationId,
  interviewerId,
  interviewerName,
  candidateProfileId,
  startMs,
  endMs,
  forCandidateSelfSchedule = false,
}) {
  const cleanInterviewer = (interviewerName || '').trim();
  const nearbyInterviews = await ProjectApplication.findAll({
    where: {
      id: { [Op.ne]: applicationId },
      status: 'INTERVIEW',
      interview_time: {
        [Op.between]: [new Date(startMs - 86400000), new Date(endMs + 86400000)],
      },
    },
    include: [
      { model: ProjectJob, attributes: ['title'], include: [{ model: Project, attributes: ['name'] }] },
      { model: CandidateProfile, attributes: ['id'], include: [{ model: User, attributes: ['full_name'] }] },
    ],
  });

  for (const other of nearbyInterviews) {
    const oStart = new Date(other.interview_time).getTime();
    const oDur = other.interview_duration || 30;
    const oEnd = oStart + oDur * 60000;
    if (startMs < oEnd && endMs > oStart) {
      const oStartStr = new Date(oStart).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
      const oEndStr = new Date(oEnd).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
      const otherCandidateName = other.CandidateProfile?.User?.full_name || 'ứng viên khác';
      const otherPos = other.ProjectJob?.title || 'vị trí khác';
      const otherInterviewer = (other.interviewer_name || '').trim();
      const isSameInterviewer =
        (other.interviewer_id && interviewerId && other.interviewer_id === interviewerId) ||
        (!other.interviewer_id && otherInterviewer && cleanInterviewer && otherInterviewer.toLowerCase() === cleanInterviewer.toLowerCase());

      if (isSameInterviewer) {
        if (forCandidateSelfSchedule) {
          throw new AppError(
            `Khung giờ này (${oStartStr} – ${oEndStr}) vừa có lịch phỏng vấn khác của người phỏng vấn "${cleanInterviewer}". Vui lòng chọn khung giờ trống khác.`,
            409
          );
        }
        throw new AppError(
          `Trùng lịch! Người phỏng vấn "${cleanInterviewer}" đã có ca phỏng vấn với ứng viên ${otherCandidateName} (${otherPos}) từ ${oStartStr} – ${oEndStr}.`,
          409
        );
      }
      if (other.candidate_profile_id === candidateProfileId) {
        throw new AppError(
          forCandidateSelfSchedule
            ? `Bạn đã có một lịch phỏng vấn khác (${otherPos}) từ ${oStartStr} – ${oEndStr}. Vui lòng chọn khung giờ khác.`
            : `Trùng lịch! Ứng viên này đã có một lịch phỏng vấn khác (${otherPos}) từ ${oStartStr} – ${oEndStr}.`,
          409
        );
      }
    }
  }
}

// POST /api/admin/project-applications/:id/schedule-interview
exports.adminScheduleInterview = async (req, res, next) => {
  try {
    const {
      interview_time,
      interview_duration = 30,
      interviewer_id,
      meet_url,
      interview_note,
      allow_self_schedule = false,
    } = req.body;

    if (!meet_url) {
      throw new AppError('Vui lòng nhập đường dẫn phòng họp (Google Meet / Zoom)', 400);
    }
    if (!allow_self_schedule && !interview_time) {
      throw new AppError('Vui lòng chọn thời gian phỏng vấn hoặc bật chế độ Để ứng viên tự chọn khung giờ', 400);
    }

    const application = await ProjectApplication.findByPk(req.params.id, {
      include: [
        {
          model: ProjectJob,
          include: [{ model: Project, attributes: ['id', 'name'] }]
        },
        {
          model: CandidateProfile,
          include: [{ model: User, attributes: ['id', 'full_name', 'email'] }]
        }
      ]
    });

    if (!application) throw new AppError('Không tìm thấy hồ sơ ứng tuyển', 404);

    if (!interviewer_id) {
      throw new AppError('Vui lòng chọn người phỏng vấn từ danh sách người phỏng vấn', 400);
    }
    const interviewer = await Interviewer.findByPk(interviewer_id);
    if (!interviewer) {
      throw new AppError('Người phỏng vấn không tồn tại trong hệ thống', 404);
    }
    const cleanInterviewer = interviewer.name;
    const durationMin = Math.min(180, Math.max(15, parseInt(interview_duration, 10) || 30));
    // Người phỏng vấn cũ của ca này (nếu admin đổi người thì báo cho người cũ là không cần tham gia nữa)
    const previousInterviewerId = application.status === 'INTERVIEW' ? application.interviewer_id : null;
    const previousTime = application.interview_time;

    let hasPresetTime = Boolean(interview_time && !allow_self_schedule);
    let startMs = null;
    let endMs = null;

    if (hasPresetTime) {
      startMs = new Date(interview_time).getTime();
      if (isNaN(startMs)) throw new AppError('Thời gian phỏng vấn không hợp lệ', 400);
      // Cùng quy tắc với lúc ứng viên tự chọn giờ: không đặt lịch vào quá khứ (cho lệch 1 phút do đồng hồ)
      if (startMs < Date.now() - 60000) throw new AppError('Không thể đặt lịch phỏng vấn vào thời gian trong quá khứ. Vui lòng chọn thời gian sắp tới.', 400);
      endMs = startMs + durationMin * 60000;

      // Giờ mới phải nằm trong giờ rảnh của người phỏng vấn; giữ nguyên giờ cũ (chỉ sửa link/ghi chú) thì không chặn
      const keepsSameTime =
        previousTime && new Date(previousTime).getTime() === startMs && application.interviewer_id === interviewer.id;
      if (!keepsSameTime) assertWithinAvailability(interviewer, startMs, durationMin);
      await assertNoInterviewConflict({
        applicationId: application.id,
        interviewerId: interviewer.id,
        interviewerName: cleanInterviewer,
        candidateProfileId: application.candidate_profile_id,
        startMs,
        endMs,
        forCandidateSelfSchedule: false,
      });
    }

    // Save interview info to application
    await application.update({
      interview_time: hasPresetTime ? interview_time : null,
      interview_duration: durationMin,
      interviewer_id: interviewer.id,
      interviewer_name: interviewer.name,
      interview_response: 'PENDING',
      candidate_reschedule_note: null,
      interview_responded_at: null,
      meet_url,
      interview_note: interview_note || null,
      status: 'INTERVIEW',
      interview_reminder_sent_at: null, // giờ mới thì nhắc lại theo giờ mới
    });

    // Báo cho người phỏng vấn qua email (gửi nền); đổi người thì báo người cũ ca đã chuyển đi
    notifyInterviewer(hasPresetTime ? 'ASSIGNED_TIME' : 'ASSIGNED_SELF', { interviewer, application });
    if (previousInterviewerId && previousInterviewerId !== interviewer.id) {
      const previousInterviewer = await Interviewer.findByPk(previousInterviewerId);
      notifyInterviewer('REASSIGNED_AWAY', { interviewer: previousInterviewer, application, time: previousTime });
    }

    // Format date for email (nếu có đặt sẵn giờ)
    const dateObj = hasPresetTime ? new Date(interview_time) : null;
    const formattedDate = dateObj
      ? dateObj.toLocaleDateString('vi-VN', {
          weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
        })
      : null;
    const formattedTime = dateObj
      ? dateObj.toLocaleTimeString('vi-VN', {
          hour: '2-digit', minute: '2-digit'
        })
      : null;

    const candidateName = application.CandidateProfile?.User?.full_name || 'Ứng viên';
    const candidateEmail = application.CandidateProfile?.User?.email;
    const projectName = application.ProjectJob?.Project?.name || 'Dự án';
    const positionName = application.ProjectJob?.title || 'Vị trí ứng tuyển';

    // Send email (gửi lỗi vẫn giữ lịch phỏng vấn, chỉ báo lại cho Admin)
    let emailSent = false;
    if (candidateEmail) {
      emailSent = await sendEmail({
        to: candidateEmail,
        subject: `[DevHub] Thư mời phỏng vấn - Vị trí ${positionName} tại dự án ${projectName}`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 20px; border-radius: 12px;">
            <div style="background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%); padding: 24px; border-radius: 8px 8px 0 0; text-align: center;">
              <h1 style="color: white; margin: 0; font-size: 24px;">DevHub</h1>
              <p style="color: rgba(255,255,255,0.85); margin: 6px 0 0; font-size: 14px;">Thư mời phỏng vấn</p>
            </div>
            <div style="background: white; padding: 28px; border-radius: 0 0 8px 8px; border: 1px solid #e5e7eb; border-top: none;">
              <p style="color: #374151; margin: 0 0 16px;">Xin chào <strong>${escapeHtml(candidateName)}</strong>,</p>
              <p style="color: #374151; margin: 0 0 24px;">
                Chúng tôi rất vui khi thông báo rằng hồ sơ của bạn cho vị trí <strong>${escapeHtml(positionName)}</strong>
                tại dự án <strong>${escapeHtml(projectName)}</strong> đã được xem xét và chúng tôi muốn mời bạn tham gia buổi phỏng vấn.
              </p>

              <div style="background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 8px; padding: 20px; margin-bottom: 24px;">
                <h3 style="color: #0369a1; margin: 0 0 12px; font-size: 16px;">📅 Thông tin buổi phỏng vấn</h3>
                <table style="width: 100%; border-collapse: collapse;">
                  <tr>
                    <td style="padding: 6px 0; color: #6b7280; width: 140px; font-size: 14px;">Dự án:</td>
                    <td style="padding: 6px 0; color: #111827; font-weight: 600; font-size: 14px;">${escapeHtml(projectName)}</td>
                  </tr>
                  <tr>
                    <td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Vị trí:</td>
                    <td style="padding: 6px 0; color: #111827; font-weight: 600; font-size: 14px;">${escapeHtml(positionName)}</td>
                  </tr>
                  ${hasPresetTime ? `
                  <tr>
                    <td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Ngày phỏng vấn:</td>
                    <td style="padding: 6px 0; color: #111827; font-weight: 600; font-size: 14px;">${formattedDate}</td>
                  </tr>
                  <tr>
                    <td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Giờ phỏng vấn:</td>
                    <td style="padding: 6px 0; color: #111827; font-weight: 600; font-size: 14px;">${formattedTime} – ${new Date(endMs).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} (${durationMin} phút)</td>
                  </tr>
                  ` : `
                  <tr>
                    <td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Thời gian:</td>
                    <td style="padding: 6px 0; color: #0369a1; font-weight: 700; font-size: 14px;">Bạn chủ động tự chọn ngày & khung giờ trống trên hệ thống (${durationMin} phút)</td>
                  </tr>
                  `}
                  <tr>
                    <td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Người phỏng vấn:</td>
                    <td style="padding: 6px 0; color: #111827; font-weight: 600; font-size: 14px;">${escapeHtml(cleanInterviewer)}</td>
                  </tr>
                  <tr>
                    <td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Hình thức:</td>
                    <td style="padding: 6px 0; color: #111827; font-size: 14px;">Trực tuyến qua Google Meet</td>
                  </tr>
                </table>
              </div>

              <div style="background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 8px; padding: 14px 16px; margin-bottom: 20px; font-size: 13px; color: #312e81;">
                💡 <strong>Chủ động chọn giờ phỏng vấn:</strong> Bạn có thể vào mục <strong>Hồ sơ ứng tuyển</strong> trên DevHub để ${
                  hasPresetTime
                    ? 'xác nhận lịch hẹn này hoặc tự chọn lại ngày & khung giờ trống khác của người phỏng vấn phù hợp với bạn nhất.'
                    : 'chọn ngay ngày & khung giờ trống của người phỏng vấn phù hợp với bạn nhất.'
                }
              </div>

              <div style="text-align: center; margin-bottom: 24px;">
                <a href="${safeHref(meet_url)}" target="_blank"
                   style="display: inline-block; background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%); color: white; padding: 12px 32px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 15px;">
                  🎥 Tham gia Google Meet
                </a>
                <p style="color: #6b7280; font-size: 12px; margin: 8px 0 0;">Link: <a href="${safeHref(meet_url)}" style="color: #6366f1;">${escapeHtml(meet_url)}</a></p>
              </div>

              ${interview_note ? `
              <div style="background: #fffbeb; border: 1px solid #fcd34d; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
                <h4 style="color: #92400e; margin: 0 0 8px; font-size: 14px;">📝 Ghi chú từ ban tổ chức:</h4>
                <p style="color: #78350f; margin: 0; font-size: 14px; line-height: 1.6;">${escapeHtml(interview_note)}</p>
              </div>
              ` : ''}

              <p style="color: #374151; margin: 0 0 8px; font-size: 14px;">
                Vui lòng đảm bảo thiết bị của bạn có kết nối internet ổn định và camera/microphone hoạt động tốt trước buổi phỏng vấn.
              </p>
              <p style="color: #374151; margin: 0; font-size: 14px;">
                Nếu có bất kỳ vấn đề gì, hãy liên hệ với chúng tôi qua email này.
              </p>

              <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;">
              <p style="color: #9ca3af; font-size: 12px; margin: 0; text-align: center;">
                DevHub — Nền tảng kết nối ứng viên IT với các dự án thực tế<br>
                Email này được gửi tự động, vui lòng không trả lời.
              </p>
            </div>
          </div>
        `
      }).then(() => true).catch((err) => { console.error('[project] Gửi thư mời phỏng vấn lỗi:', err.message); return false; });
    }

    const u = application.CandidateProfile?.User;
    if (u) {
      await logActivity(req, {
        action: 'INTERVIEW_SCHEDULED',
        entity_type: 'project_application',
        entity_id: application.id,
        entity_name: positionName,
        description: hasPresetTime
          ? `Đã xếp lịch phỏng vấn cho ${u.full_name} lúc ${formattedTime} ${formattedDate} (ứng viên có thể xác nhận hoặc tự đổi giờ trống)`
          : `Đã gửi lời mời phỏng vấn cho ${u.full_name} (ứng viên tự chọn ngày & khung giờ trống trên lịch của ${cleanInterviewer})`,
        metadata: { project_job_id: application.project_job_id, user_id: u.id },
        notify_user_ids: [u.id],
        notify_link: '/candidate/applications', // ứng viên vào xem lịch, xác nhận hoặc đổi giờ
        skip_email: true, // thư mời phỏng vấn đã được gửi riêng (bên trên)
      });
    }

    const interviewerNotice = interviewer.email
      ? ` Người phỏng vấn ${cleanInterviewer} được báo qua email ${interviewer.email}.`
      : ` Người phỏng vấn ${cleanInterviewer} chưa có email nên chưa được báo (bổ sung email ở trang Người phỏng vấn).`;
    res.json({
      success: true,
      data: application,
      message: (emailSent
        ? hasPresetTime
          ? `Đã đặt lịch phỏng vấn và gửi email đến ${candidateEmail}.`
          : `Đã gửi lời mời phỏng vấn để ứng viên tự chọn giờ trống (đã gửi email đến ${candidateEmail}).`
        : 'Đã cập nhật lời mời phỏng vấn (ứng viên nhận thông báo trong hệ thống) nhưng chưa gửi được email.') + interviewerNotice,
      interviewer_notified: Boolean(interviewer.email),
    });
  } catch (error) { next(error); }
};

// Helper: đồng bộ các interviewer_name cũ (nếu có) thành bản ghi Interviewer thực thụ + đảm bảo mọi Interviewer đều có share_token
async function ensureInterviewersSynced(reqUser) {
  let list = await Interviewer.findAll({ order: [['created_at', 'ASC']] });
  if (list.length === 0 && reqUser?.full_name) {
    const created = await Interviewer.create({
      name: reqUser.full_name.trim(),
      title: 'Ban quản lý dự án',
      email: reqUser.email ? normalizeEmail(reqUser.email) : null,
      share_token: uuidv4(),
      is_active: true,
    });
    list = [created];
  }
  // Đảm bảo tất cả bản ghi Interviewer đều có share_token duy nhất
  for (const person of list) {
    if (!person.share_token) {
      await person.update({ share_token: uuidv4() });
    }
  }
  // Nếu có lịch phỏng vấn cũ chỉ có interviewer_name mà chưa có interviewer_id -> tự động gắn hoặc tạo Interviewer
  const unlinkedApps = await ProjectApplication.findAll({
    where: {
      interview_time: { [Op.ne]: null },
      interviewer_id: null,
    },
  });
  for (const app of unlinkedApps) {
    const rawName = (app.interviewer_name || '').trim() || reqUser?.full_name?.trim() || 'Ban quản lý dự án';
    let found = list.find((i) => i.name.toLowerCase() === rawName.toLowerCase());
    if (!found) {
      found = await Interviewer.create({
        name: rawName,
        title: 'Người phỏng vấn',
        share_token: uuidv4(),
        is_active: true,
      });
      list.push(found);
    }
    await app.update({ interviewer_id: found.id, interviewer_name: found.name });
  }
  return list;
}

// GET /api/admin/interviewers — Danh sách người phỏng vấn đã tạo
exports.adminGetInterviewers = async (req, res, next) => {
  try {
    const interviewers = await ensureInterviewersSynced(req.user);
    res.json({ success: true, data: interviewers });
  } catch (error) { next(error); }
};

// POST /api/admin/interviewers — Tạo người phỏng vấn mới
exports.adminCreateInterviewer = async (req, res, next) => {
  try {
    const { name, title, email, default_meet_url } = req.body;
    const cleanName = (name || '').trim();
    if (!cleanName) throw new AppError('Vui lòng nhập tên người phỏng vấn', 400);
    if (!isValidEmail(email)) {
      throw new AppError('Vui lòng nhập email hợp lệ của người phỏng vấn (dùng để báo lịch và nhắc trước giờ phỏng vấn)', 400);
    }

    const existing = await Interviewer.findOne({
      where: sequelize.where(sequelize.fn('LOWER', sequelize.col('name')), cleanName.toLowerCase()),
    });
    if (existing) {
      throw new AppError(`Người phỏng vấn "${cleanName}" đã tồn tại trong danh sách`, 409);
    }

    const interviewer = await Interviewer.create({
      name: cleanName,
      title: (title || '').trim() || null,
      email: normalizeEmail(email),
      default_meet_url: (default_meet_url || '').trim() || null,
      share_token: uuidv4(),
      is_active: true,
    });

    res.status(201).json({
      success: true,
      data: interviewer,
      message: `Đã thêm người phỏng vấn "${interviewer.name}"`,
    });
  } catch (error) { next(error); }
};

// POST /api/admin/interviewers/:id/regenerate-token — Đổi link share mới cho người phỏng vấn
exports.adminRegenerateInterviewerToken = async (req, res, next) => {
  try {
    const interviewer = await Interviewer.findByPk(req.params.id);
    if (!interviewer) throw new AppError('Không tìm thấy người phỏng vấn', 404);
    await interviewer.update({ share_token: uuidv4() });
    res.json({
      success: true,
      data: interviewer,
      message: `Đã tạo mới đường dẫn chia sẻ cho "${interviewer.name}"`,
    });
  } catch (error) { next(error); }
};

// PUT /api/admin/interviewers/:id — Cập nhật thông tin người phỏng vấn
exports.adminUpdateInterviewer = async (req, res, next) => {
  try {
    const interviewer = await Interviewer.findByPk(req.params.id);
    if (!interviewer) throw new AppError('Không tìm thấy người phỏng vấn', 404);

    const { name, title, email, default_meet_url, is_active, availability } = req.body;
    const cleanName = name !== undefined ? (name || '').trim() : interviewer.name;
    if (!cleanName) throw new AppError('Tên người phỏng vấn không được để trống', 400);
    if (email !== undefined && !isValidEmail(email)) {
      throw new AppError('Vui lòng nhập email hợp lệ của người phỏng vấn (dùng để báo lịch và nhắc trước giờ phỏng vấn)', 400);
    }

    if (cleanName.toLowerCase() !== interviewer.name.toLowerCase()) {
      const dup = await Interviewer.findOne({
        where: {
          id: { [Op.ne]: interviewer.id },
          [Op.and]: [sequelize.where(sequelize.fn('LOWER', sequelize.col('name')), cleanName.toLowerCase())],
        },
      });
      if (dup) throw new AppError(`Tên người phỏng vấn "${cleanName}" đã tồn tại`, 409);
    }

    await interviewer.update({
      name: cleanName,
      title: title !== undefined ? ((title || '').trim() || null) : interviewer.title,
      email: email !== undefined ? normalizeEmail(email) : interviewer.email,
      default_meet_url: default_meet_url !== undefined ? ((default_meet_url || '').trim() || null) : interviewer.default_meet_url,
      is_active: is_active !== undefined ? Boolean(is_active) : interviewer.is_active,
      availability: availability !== undefined ? normalizeAvailability(availability) : interviewer.availability,
    });

    // Đồng bộ tên hiển thị trên các lịch phỏng vấn của người này
    await ProjectApplication.update(
      { interviewer_name: cleanName },
      { where: { interviewer_id: interviewer.id } }
    );

    res.json({ success: true, data: interviewer, message: 'Đã cập nhật người phỏng vấn' });
  } catch (error) { next(error); }
};

// DELETE /api/admin/interviewers/:id — Xóa người phỏng vấn
exports.adminDeleteInterviewer = async (req, res, next) => {
  try {
    const interviewer = await Interviewer.findByPk(req.params.id);
    if (!interviewer) throw new AppError('Không tìm thấy người phỏng vấn', 404);

    const upcomingCount = await ProjectApplication.count({
      where: {
        interviewer_id: interviewer.id,
        status: 'INTERVIEW',
        interview_time: { [Op.gte]: new Date() },
      },
    });
    if (upcomingCount > 0) {
      throw new AppError(
        `Người phỏng vấn "${interviewer.name}" đang có ${upcomingCount} ca phỏng vấn sắp diễn ra. Vui lòng đổi người phỏng vấn cho các ca đó trước khi xóa.`,
        400
      );
    }

    await interviewer.destroy();
    res.json({ success: true, message: `Đã xóa người phỏng vấn "${interviewer.name}"` });
  } catch (error) { next(error); }
};

// GET /api/admin/interviews — Lấy toàn bộ lịch phỏng vấn + danh sách người phỏng vấn
exports.adminGetInterviewSchedule = async (req, res, next) => {
  try {
    const interviewers = await ensureInterviewersSynced(req.user);
    const interviews = await ProjectApplication.findAll({
      where: {
        status: { [Op.in]: ['INTERVIEW', 'ACCEPTED', 'REVIEWING', 'REJECTED'] },
        // Lấy cả ca đã mời nhưng ứng viên chưa chọn giờ (để hiện nhóm "Chờ ứng viên chọn giờ")
        [Op.or]: [{ interview_time: { [Op.ne]: null } }, { status: 'INTERVIEW' }],
      },
      include: [
        { model: Interviewer },
        {
          model: ProjectJob,
          attributes: ['id', 'title', 'project_id'],
          include: [{ model: Project, attributes: ['id', 'name'] }],
        },
        {
          model: CandidateProfile,
          attributes: ['id'],
          include: [{ model: User, attributes: ['id', 'full_name', 'email', 'avatar_url'] }],
        },
      ],
      order: [['interview_time', 'ASC']],
    });

    res.json({
      success: true,
      data: interviews,
      interviewers,
      criteria: INTERVIEW_CRITERIA,
    });
  } catch (error) { next(error); }
};

// GET /api/project-jobs/interviewer-portal/:token — Trang share cho Người phỏng vấn xem danh sách ứng viên & chấm kết quả
exports.getInterviewerPortal = async (req, res, next) => {
  try {
    const token = (req.params.token || '').trim();
    if (!token) throw new AppError('Đường dẫn không hợp lệ', 400);

    const interviewer = await Interviewer.findOne({ where: { share_token: token } });
    if (!interviewer) {
      throw new AppError('Đường dẫn chia sẻ không tồn tại hoặc đã được làm mới', 404);
    }

    const applications = await ProjectApplication.findAll({
      where: {
        [Op.and]: [
          { [Op.or]: [{ interview_time: { [Op.ne]: null } }, { status: 'INTERVIEW' }] },
          {
            [Op.or]: [
              { interviewer_id: interviewer.id },
              {
                interviewer_id: null,
                [Op.and]: [
                  sequelize.where(
                    sequelize.fn('LOWER', sequelize.col('ProjectApplication.interviewer_name')),
                    interviewer.name.toLowerCase()
                  ),
                ],
              },
            ],
          },
        ],
      },
      include: [
        {
          model: ProjectJob,
          attributes: ['id', 'title', 'description', 'requirements', 'benefits', 'budget', 'quantity', 'experience', 'project_id'],
          include: [
            { model: Project, attributes: ['id', 'name', 'description', 'status'] },
            { model: Skill, through: { attributes: [] }, attributes: ['id', 'name'] },
          ],
        },
        {
          model: CandidateProfile,
          attributes: [
            'id', 'professional_title', 'competency_score', 'github_url', 'portfolio_url',
            'cv_url', 'cv_name', 'phone', 'address', 'avatar_url', 'introduction',
          ],
          include: [
            { model: User, attributes: ['id', 'full_name', 'email'] },
            { model: Skill, through: { attributes: [] }, attributes: ['id', 'name'] },
            { model: Experience, attributes: ['id', 'type', 'job_title', 'company_name', 'start_date', 'end_date', 'description', 'technologies', 'link_url'] },
          ],
        },
      ],
      order: [['interview_time', 'DESC']],
    });

    res.json({
      success: true,
      data: {
        interviewer: {
          id: interviewer.id,
          name: interviewer.name,
          title: interviewer.title,
          default_meet_url: interviewer.default_meet_url,
          availability: interviewer.availability || null,
        },
        criteria: INTERVIEW_CRITERIA,
        applications,
      },
    });
  } catch (error) { next(error); }
};

// PUT /api/project-jobs/interviewer-portal/:token/availability — Người phỏng vấn tự đặt giờ rảnh nhận phỏng vấn
// (mặc định theo tuần + chỉnh tay từng ngày; gửi null để bỏ giới hạn, mọi giờ đều mở)
exports.updateInterviewerAvailability = async (req, res, next) => {
  try {
    const token = (req.params.token || '').trim();
    const interviewer = token ? await Interviewer.findOne({ where: { share_token: token } }) : null;
    if (!interviewer) throw new AppError('Đường dẫn chia sẻ không tồn tại hoặc đã được làm mới', 404);
    if (req.body?.availability === undefined) throw new AppError('Thiếu dữ liệu giờ rảnh', 400);

    await interviewer.update({ availability: normalizeAvailability(req.body.availability) });
    res.json({
      success: true,
      data: { availability: interviewer.availability },
      message: interviewer.availability
        ? 'Đã lưu giờ rảnh. Ứng viên và Ban quản lý chỉ xếp được lịch trong các giờ này.'
        : 'Đã bỏ giới hạn giờ rảnh: mọi khung giờ đều có thể được xếp lịch.',
    });
  } catch (error) { next(error); }
};

// POST /api/project-jobs/interviewer-portal/:token/applications/:appId/evaluate
// Người phỏng vấn chấm điểm 5 tiêu chí + chọn kết luận (PASS -> tự động duyệt vào Workspace, REJECT -> tự động từ chối, CONSIDER -> lưu cân nhắc)
exports.submitInterviewerEvaluation = async (req, res, next) => {
  try {
    const token = (req.params.token || '').trim();
    const { appId } = req.params;
    const { result, criteria_scores, feedback } = req.body;

    if (!['PASS', 'CONSIDER', 'REJECT'].includes(result)) {
      throw new AppError('Vui lòng chọn kết luận phỏng vấn (Đạt / Cân nhắc / Không đạt)', 400);
    }

    const interviewer = await Interviewer.findOne({ where: { share_token: token } });
    if (!interviewer) {
      throw new AppError('Đường dẫn chia sẻ không hợp lệ hoặc đã hết hạn', 404);
    }

    const application = await ProjectApplication.findByPk(appId, {
      include: [
        { model: ProjectJob, include: [{ model: Project, attributes: ['id', 'name', 'status'] }] },
        { model: CandidateProfile, include: [{ model: User, attributes: ['id', 'full_name', 'email'] }] },
      ],
    });
    if (!application) throw new AppError('Không tìm thấy hồ sơ ứng tuyển', 404);
    // Dự án đã nghiệm thu / đã hủy thì không chấm phỏng vấn nữa (chấm Đạt sẽ tự thêm ứng viên vào Workspace đã đóng)
    if (['COMPLETED', 'CANCELLED'].includes(application.ProjectJob?.Project?.status)) {
      throw new AppError('Dự án này đã kết thúc nên không thể chấm kết quả phỏng vấn nữa', 400);
    }

    const belongsToThisInterviewer =
      application.interviewer_id === interviewer.id ||
      (!application.interviewer_id &&
        (application.interviewer_name || '').trim().toLowerCase() === interviewer.name.toLowerCase());
    if (!belongsToThisInterviewer) {
      throw new AppError('Hồ sơ ứng viên này không thuộc danh sách phỏng vấn của bạn', 403);
    }

    if (application.status === 'ACCEPTED' && result === 'REJECT') {
      throw new AppError(
        'Ứng viên này đã được thêm vào Không gian làm việc (Workspace) nên không thể chuyển sang Từ chối.',
        400
      );
    }

    // Kiểm tra và tính điểm trung bình của 5 tiêu chí chuẩn (thang 1–10)
    const normalizedScores = {};
    let sum = 0;
    for (const c of INTERVIEW_CRITERIA) {
      const rawVal = criteria_scores?.[c.key];
      const num = Number(rawVal);
      if (!Number.isFinite(num) || num < 1 || num > 10) {
        throw new AppError(`Vui lòng chấm điểm tiêu chí "${c.label}" trong khoảng từ 1 đến 10`, 400);
      }
      const rounded = Math.round(num * 10) / 10;
      normalizedScores[c.key] = rounded;
      sum += rounded;
    }
    const avgScore = Math.round((sum / INTERVIEW_CRITERIA.length) * 10) / 10;
    const cleanFeedback = (feedback || '').trim() || null;

    await application.update({
      interviewer_id: interviewer.id,
      interviewer_name: interviewer.name,
      interview_result: result,
      interview_score: avgScore,
      interview_criteria_scores: normalizedScores,
      interview_feedback: cleanFeedback,
      interview_evaluated_at: new Date(),
    });

    // Tự động xử lý trạng thái hồ sơ theo kết luận của người phỏng vấn
    if (result === 'PASS' && application.status !== 'ACCEPTED') {
      await applyProjectApplicationStatusChange(application, 'ACCEPTED', req);
    } else if (result === 'REJECT' && application.status !== 'REJECTED') {
      await applyProjectApplicationStatusChange(application, 'REJECTED', req);
    } else if (result === 'CONSIDER' && !['ACCEPTED', 'REJECTED'].includes(application.status)) {
      await application.update({ status: 'REVIEWING' });
    }

    const candidateName = application.CandidateProfile?.User?.full_name || 'Ứng viên';
    const positionName = application.ProjectJob?.title || 'Vị trí dự án';
    const projectName = application.ProjectJob?.Project?.name || 'Dự án';
    const resultLabel =
      result === 'PASS'
        ? 'ĐẠT (Đã tự động duyệt vào Workspace)'
        : result === 'REJECT'
        ? 'KHÔNG ĐẠT (Đã tự động từ chối hồ sơ)'
        : 'CÂN NHẮC THÊM';

    await notifyAdmins({
      type: 'APPLICATION',
      title: `Kết quả phỏng vấn: ${candidateName} — ${avgScore}/10`,
      message: `Người phỏng vấn ${interviewer.name} đã chấm ${candidateName} (${positionName} · ${projectName}): ${avgScore}/10 — ${resultLabel}.`,
      link: application.ProjectJob?.project_id
        ? `/admin/projects/${application.ProjectJob.project_id}/jobs?job=${application.project_job_id}`
        : '/admin/projects/interviewers',
    });

    res.json({
      success: true,
      data: application,
      message:
        result === 'PASS'
          ? `Đã lưu kết quả (${avgScore}/10) và tự động duyệt ứng viên vào Workspace dự án!`
          : result === 'REJECT'
          ? `Đã lưu kết quả (${avgScore}/10) và tự động từ chối hồ sơ ứng viên.`
          : `Đã lưu kết quả đánh giá phỏng vấn (${avgScore}/10 — Cân nhắc thêm).`,
    });
  } catch (error) { next(error); }
};

// GET /api/candidates/project-applications/:id/interview-slots — Lấy danh sách các ca đã bận của Người phỏng vấn & của Ứng viên để Ứng viên tự chọn khung giờ trống
exports.candidateGetInterviewSlots = async (req, res, next) => {
  try {
    const profile = await CandidateProfile.findOne({ where: { user_id: req.user.id } });
    if (!profile) throw new AppError('Không tìm thấy hồ sơ ứng viên', 404);

    const application = await ProjectApplication.findOne({
      where: { id: req.params.id, candidate_profile_id: profile.id },
      include: [
        { model: Interviewer },
        { model: ProjectJob, attributes: ['id', 'title'], include: [{ model: Project, attributes: ['id', 'name'] }] },
      ],
    });

    if (!application) throw new AppError('Không tìm thấy đơn ứng tuyển dự án', 404);
    if (application.status !== 'INTERVIEW') {
      throw new AppError('Đơn ứng tuyển này không ở trạng thái phỏng vấn', 400);
    }

    let interviewer = application.Interviewer || null;
    if (!interviewer && application.interviewer_name) {
      interviewer = await Interviewer.findOne({
        where: sequelize.where(
          sequelize.fn('LOWER', sequelize.col('name')),
          application.interviewer_name.trim().toLowerCase()
        ),
      });
    }
    // Người phỏng vấn do Admin chọn khi đặt lịch; không có thì báo chờ Admin gửi lại lịch (không tự gán người khác)
    if (!interviewer) throw new AppError(NO_INTERVIEWER_MESSAGE, 400);

    const interviewerId = interviewer.id;
    const interviewerName = interviewer.name;
    const durationMin = application.interview_duration || 30;

    // Lấy toàn bộ ca phỏng vấn có lịch từ đầu ngày hôm nay trở đi để ứng viên thấy chính xác các khung giờ đã bận
    const fromTime = new Date(Date.now() - 12 * 3600000);
    const allScheduled = await ProjectApplication.findAll({
      where: {
        id: { [Op.ne]: application.id },
        status: 'INTERVIEW',
        interview_time: { [Op.gte]: fromTime },
      },
      include: [{ model: ProjectJob, attributes: ['title'] }],
      order: [['interview_time', 'ASC']],
    });

    const busySlots = [];
    for (const other of allScheduled) {
      const isSameCandidate = other.candidate_profile_id === profile.id;
      const otherIvName = (other.interviewer_name || '').trim();
      const isSameInterviewer =
        (other.interviewer_id && interviewerId && other.interviewer_id === interviewerId) ||
        (!other.interviewer_id &&
          otherIvName &&
          interviewerName &&
          otherIvName.toLowerCase() === interviewerName.toLowerCase());

      if (isSameCandidate || isSameInterviewer) {
        busySlots.push({
          start_time: other.interview_time,
          duration: other.interview_duration || 30,
          busy_type: isSameCandidate ? 'CANDIDATE' : 'INTERVIEWER',
          job_title: isSameCandidate ? other.ProjectJob?.title || 'Vị trí khác của bạn' : null,
        });
      }
    }

    res.json({
      success: true,
      data: {
        interviewer_id: interviewerId,
        interviewer_name: interviewerName,
        interviewer_title: interviewer.title || null,
        interviewer_email: interviewer.email || null,
        interviewer_availability: interviewer.availability || null,
        interview_duration: durationMin,
        current_interview_time: application.interview_time,
        busy_slots: busySlots,
      },
    });
  } catch (error) { next(error); }
};

// PUT /api/candidates/project-applications/:id/interview-response — Ứng viên tự chọn/đổi giờ phỏng vấn trực tiếp, xác nhận hoặc gửi ghi chú dời lịch
exports.candidateRespondInterview = async (req, res, next) => {
  try {
    const { response, interview_time, note } = req.body;
    if (!['CONFIRMED', 'SELF_SCHEDULED', 'RESCHEDULE_REQUESTED'].includes(response)) {
      throw new AppError('Phản hồi lịch phỏng vấn không hợp lệ', 400);
    }

    const profile = await CandidateProfile.findOne({ where: { user_id: req.user.id } });
    if (!profile) throw new AppError('Không tìm thấy hồ sơ ứng viên', 404);

    const application = await ProjectApplication.findOne({
      where: { id: req.params.id, candidate_profile_id: profile.id },
      include: [
        { model: Interviewer },
        {
          model: ProjectJob,
          include: [{ model: Project, attributes: ['id', 'name'] }],
        },
        {
          model: CandidateProfile,
          include: [{ model: User, attributes: ['id', 'full_name', 'email'] }],
        },
      ],
    });

    if (!application) throw new AppError('Không tìm thấy đơn ứng tuyển dự án', 404);
    if (application.status !== 'INTERVIEW') {
      throw new AppError('Đơn ứng tuyển này không ở trạng thái phỏng vấn', 400);
    }

    const candidateName = application.CandidateProfile?.User?.full_name || 'Ứng viên';
    const positionName = application.ProjectJob?.title || 'Vị trí dự án';
    const projectName = application.ProjectJob?.Project?.name || 'Dự án';
    const targetLink = application.ProjectJob?.project_id
      ? `/admin/projects/${application.ProjectJob.project_id}/jobs?job=${application.project_job_id}`
      : '/admin/projects';

    // TRƯỜNG HỢP 1: Ứng viên chủ động chọn / đổi khung giờ trống trực tiếp trên lịch của Người phỏng vấn
    if (response === 'SELF_SCHEDULED') {
      if (!interview_time) {
        throw new AppError('Vui lòng chọn ngày và khung giờ phỏng vấn', 400);
      }
      const startMs = new Date(interview_time).getTime();
      if (isNaN(startMs)) {
        throw new AppError('Thời gian phỏng vấn đã chọn không hợp lệ', 400);
      }
      if (startMs < Date.now() - 60000) {
        throw new AppError('Không thể chọn thời gian trong quá khứ. Vui lòng chọn một khung giờ sắp tới.', 400);
      }

      let interviewer = application.Interviewer || null;
      if (!interviewer && application.interviewer_name) {
        interviewer = await Interviewer.findOne({
          where: sequelize.where(
            sequelize.fn('LOWER', sequelize.col('name')),
            application.interviewer_name.trim().toLowerCase()
          ),
        });
      }
      if (!interviewer) throw new AppError(NO_INTERVIEWER_MESSAGE, 400);

      const interviewerId = interviewer.id;
      const interviewerName = interviewer.name;
      const durationMin = application.interview_duration || 30;
      const endMs = startMs + durationMin * 60000;

      // Chỉ được chọn trong giờ rảnh người phỏng vấn đã đặt, rồi kiểm tra chống trùng lịch với người phỏng vấn & lịch khác của ứng viên
      assertWithinAvailability(interviewer, startMs, durationMin, { forCandidate: true });
      await assertNoInterviewConflict({
        applicationId: application.id,
        interviewerId,
        interviewerName,
        candidateProfileId: profile.id,
        startMs,
        endMs,
        forCandidateSelfSchedule: true,
      });

      const hadPreviousTime = Boolean(application.interview_time);
      await application.update({
        interview_time: new Date(startMs),
        interviewer_id: interviewerId,
        interviewer_name: interviewerName,
        interview_response: 'CONFIRMED',
        candidate_reschedule_note: (note || '').trim() || null,
        interview_responded_at: new Date(),
        interview_reminder_sent_at: null, // giờ mới thì nhắc lại theo giờ mới
      });
      notifyInterviewer('CANDIDATE_PICKED', { interviewer, application });

      const dtObj = new Date(startMs);
      const formattedDate = dtObj.toLocaleDateString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
      const formattedTime = `${dtObj.toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
      })} – ${new Date(endMs).toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
      })}`;

      await notifyAdmins({
        title: hadPreviousTime
          ? `Ứng viên đã tự chọn lại giờ phỏng vấn (${formattedDate})`
          : `Ứng viên đã chọn khung giờ phỏng vấn (${formattedDate})`,
        message: `${candidateName} đã chủ động chốt lịch phỏng vấn vị trí "${positionName}" (${projectName}) với ${interviewerName} vào ${formattedTime} ngày ${formattedDate}.${
          (note || '').trim() ? ` Ghi chú: "${note.trim()}"` : ''
        }`,
        type: 'APPLICATION',
        link: targetLink,
      });

      return res.json({
        success: true,
        data: application,
        message: `Đã chốt lịch phỏng vấn vào ${formattedTime} ngày ${formattedDate}!`,
      });
    }

    // TRƯỜNG HỢP 2 & 3: Xác nhận giờ hiện tại hoặc gửi ghi chú xin dời lịch
    if (!application.interview_time && response === 'CONFIRMED') {
      throw new AppError('Vui lòng chọn ngày và khung giờ phỏng vấn trước khi xác nhận', 400);
    }
    if (response === 'RESCHEDULE_REQUESTED' && !(note || '').trim()) {
      throw new AppError('Vui lòng nhập lý do hoặc thời gian đề xuất', 400);
    }

    await application.update({
      interview_response: response,
      candidate_reschedule_note: response === 'RESCHEDULE_REQUESTED' ? note.trim() : null,
      interview_responded_at: new Date(),
    });

    if (response === 'CONFIRMED') {
      await notifyAdmins({
        title: 'Ứng viên đã xác nhận tham gia phỏng vấn',
        message: `${candidateName} đã xác nhận tham gia buổi phỏng vấn vị trí "${positionName}" (${projectName}).`,
        type: 'APPLICATION',
        link: targetLink,
      });
    } else {
      await notifyAdmins({
        title: 'Ứng viên xin dời lịch phỏng vấn',
        message: `${candidateName} xin đổi lịch phỏng vấn vị trí "${positionName}" (${projectName}). Đề xuất: "${note.trim()}"`,
        type: 'APPLICATION',
        link: targetLink,
      });
    }

    res.json({
      success: true,
      data: application,
      message: response === 'CONFIRMED'
        ? 'Đã xác nhận tham gia buổi phỏng vấn!'
        : 'Đã gửi yêu cầu đổi giờ phỏng vấn tới Ban quản lý dự án.',
    });
  } catch (error) { next(error); }
};
