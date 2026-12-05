const { Op } = require('sequelize');
const {
  sequelize, JobPost, JobPostSkill, Skill, Company, User, Application, ApplicationStatusHistory, SavedJob, CandidateProfile,
} = require('../models');
const AppError = require('../utils/AppError');
const { createNotification, notifyAdmins } = require('./notificationController');
const { parseJobDescriptionFile } = require('../utils/jdParser');
const { normName } = require('../utils/cvParser');

// Các trường tin tuyển dụng mà Nhà tuyển dụng / Admin được phép nhập (không cho sửa status, post_type...)
const JOB_FIELDS = [
  'title', 'description', 'requirements', 'benefits', 'work_type', 'location', 'work_address', 'working_time',
  'experience', 'position_level', 'salary_min', 'salary_max', 'quantity', 'deadline',
];
const pickJobFields = (body) => {
  const out = {};
  for (const f of JOB_FIELDS) {
    if (body[f] === undefined) continue;
    const blank = typeof body[f] === 'string' && body[f].trim() === '';
    out[f] = blank && f !== 'title' && f !== 'description' ? null : body[f];
  }
  return out;
};
const assertValidDeadline = (deadline) => {
  if (deadline && new Date(deadline) < new Date()) throw new AppError('Hạn nộp hồ sơ phải sau thời điểm hiện tại', 400);
};
const assertValidSalary = ({ salary_min, salary_max }) => {
  if (salary_min && salary_max && parseFloat(salary_min) > parseFloat(salary_max)) {
    throw new AppError('Lương tối thiểu không được lớn hơn lương tối đa', 400);
  }
};
const assertCompleteJob = (data) => {
  const missing = [];
  if (!data.title || !String(data.title).trim()) missing.push('tiêu đề công việc');
  if (!data.work_type || !String(data.work_type).trim()) missing.push('hình thức làm việc');
  if (!data.location || !String(data.location).trim()) missing.push('tỉnh/thành phố làm việc');
  if (!data.description || !String(data.description).trim()) missing.push('mô tả công việc');
  if (missing.length > 0) {
    throw new AppError(`Vui lòng nhập đầy đủ thông tin bắt buộc trước khi đăng tin (còn thiếu: ${missing.join(', ')})`, 400);
  }
};

// Tự động chuyển các tin đã quá hạn nộp hồ sơ sang trạng thái CLOSED (Đã đóng)
const closeExpiredJobs = async () => {
  await JobPost.update(
    { status: 'CLOSED' },
    {
      where: {
        status: { [Op.in]: ['OPEN', 'PENDING_APPROVAL'] },
        deadline: { [Op.ne]: null, [Op.lt]: new Date() },
      },
    },
  );
};
exports.closeExpiredJobs = closeExpiredJobs;

// Một số tỉnh/thành hay được nhập theo nhiều cách khác nhau → lọc theo mọi cách viết
const { getCandidateSignals, scoreJobs, loadJobSkills } = require('../utils/jobMatch');
const { getAiCandidateContext, scoreJobByAi, scoreJobsByAi } = require('../utils/aiJobMatch');

const LOCATION_ALIASES = {
  'TP. Hồ Chí Minh': ['Hồ Chí Minh', 'HCM', 'Sài Gòn', 'Ho Chi Minh'],
  'Hà Nội': ['Hà Nội', 'Hanoi', 'Ha Noi'],
  'Đà Nẵng': ['Đà Nẵng', 'Da Nang'],
};
const ANYWHERE = 'REMOTE_ANY'; // lựa chọn "Toàn quốc / Remote"

// GET /api/jobs — public job listing with filters
exports.getJobs = async (req, res, next) => {
  try {
    await closeExpiredJobs();
    const {
      keyword, skill_id, work_type, post_type, salary_min, salary_max,
      location, experience, position_level, salary_from, salary_to, sort = 'newest',
      page = 1, limit = 10,
    } = req.query;
    const where = { status: 'OPEN' };
    const and = [];
    // Tin đã hết hạn nộp hồ sơ thì không hiển thị nữa (vẫn mở được bằng đường link trực tiếp)
    and.push({ [Op.or]: [{ deadline: null }, { deadline: { [Op.gte]: new Date() } }] });
    if (keyword) {
      and.push({
        [Op.or]: [
          { title: { [Op.iLike]: `%${keyword}%` } },
          { description: { [Op.iLike]: `%${keyword}%` } },
          { requirements: { [Op.iLike]: `%${keyword}%` } },
          { company_id: { [Op.in]: sequelize.literal(`(SELECT id FROM companies WHERE name ILIKE ${sequelize.escape(`%${keyword}%`)})`) } },
        ],
      });
    }
    if (work_type) where.work_type = work_type;
    if (post_type) where.post_type = post_type;
    if (experience) where.experience = experience;
    if (position_level) where.position_level = position_level;
    if (salary_min) where.salary_min = { [Op.gte]: parseFloat(salary_min) };
    if (salary_max) where.salary_max = { [Op.lte]: parseFloat(salary_max) };
    if (location === ANYWHERE) {
      and.push({ [Op.or]: [{ location: { [Op.iLike]: '%Toàn quốc%' } }, { location: null }, { work_type: 'REMOTE' }] });
    } else if (location) {
      const names = LOCATION_ALIASES[location] || [location.replace(/^(TP\.?|Thành phố)\s*/i, '')];
      and.push({
        [Op.or]: names.flatMap((n) => [
          { location: { [Op.iLike]: `%${n}%` } },
          { work_address: { [Op.iLike]: `%${n}%` } },
        ]),
      });
    }
    // Khoảng lương mong muốn: tin có khoảng lương giao với khoảng này (tin "thỏa thuận" vẫn được hiển thị)
    if (salary_from) and.push({ [Op.or]: [{ salary_max: null }, { salary_max: { [Op.gte]: parseFloat(salary_from) } }] });
    if (salary_to) and.push({ [Op.or]: [{ salary_min: null }, { salary_min: { [Op.lte]: parseFloat(salary_to) } }] });
    if (and.length) where[Op.and] = and;

    // Ứng viên có hồ sơ (kỹ năng / kinh nghiệm / dự án): chấm độ phù hợp từng tin và cho phép xếp theo sort=match ("Phù hợp với bạn") hoặc sort=ai_match ("Đề xuất AI")
    const sig = await getCandidateSignals(req);
    const aiCtx = await getAiCandidateContext(req);
    const personalized = !!(sig || aiCtx);

    const offset = (parseInt(page) - 1) * parseInt(limit);
    const include = [
      { model: Skill, through: { attributes: [] }, attributes: ['id', 'name'] },
      { model: Company, attributes: ['id', 'name', 'logo_url', 'address'] },
    ];
    // Filter by skill if provided
    if (skill_id) {
      include[0].where = { id: skill_id };
      include[0].required = true;
    }

    let count; let rows; let matches = null; let aiMatches = null;
    if (sort === 'match' && sig) {
      // Chấm điểm toàn bộ tin thỏa bộ lọc rồi phân trang theo điểm (xếp hạng đúng trên mọi trang)
      const pool = await JobPost.findAll({
        where: skill_id
          ? { ...where, [Op.and]: [...(where[Op.and] || []), { id: { [Op.in]: sequelize.literal(`(SELECT job_post_id FROM job_post_skills WHERE skill_id = ${sequelize.escape(skill_id)})`) } }] }
          : where,
        attributes: ['id', 'title', 'experience', 'position_level', 'posted_at'],
        raw: true,
      });
      const skillsMap = await loadJobSkills(pool.map((j) => j.id));
      const all = scoreJobs(pool, skillsMap, sig);
      const ranked = pool.sort((a, b) => (all.get(b.id).percent - all.get(a.id).percent) || (new Date(b.posted_at) - new Date(a.posted_at)));
      count = ranked.length;
      const pageIds = ranked.slice(offset, offset + parseInt(limit)).map((j) => j.id);
      const pageRows = await JobPost.findAll({ where: { id: pageIds }, include: [include[0] && { ...include[0], where: undefined, required: false }, include[1]].filter(Boolean) });
      const byId = new Map(pageRows.map((r) => [r.id, r]));
      rows = pageIds.map((id) => byId.get(id)).filter(Boolean);
      matches = all;
      if (aiCtx) aiMatches = scoreJobsByAi(rows.map((r) => r.toJSON()), skillsMap, aiCtx);
    } else if (sort === 'ai_match' && aiCtx) {
      // Chấm điểm & xếp hạng theo mô hình Học máy tự huấn luyện
      const pool = await JobPost.findAll({
        where: skill_id
          ? { ...where, [Op.and]: [...(where[Op.and] || []), { id: { [Op.in]: sequelize.literal(`(SELECT job_post_id FROM job_post_skills WHERE skill_id = ${sequelize.escape(skill_id)})`) } }] }
          : where,
        attributes: ['id', 'title', 'description', 'requirements', 'experience', 'position_level', 'posted_at'],
        raw: true,
      });
      const skillsMap = await loadJobSkills(pool.map((j) => j.id));
      const allAi = scoreJobsByAi(pool, skillsMap, aiCtx);
      const ranked = pool.sort((a, b) => (allAi.get(b.id).percent - allAi.get(a.id).percent) || (new Date(b.posted_at) - new Date(a.posted_at)));
      count = ranked.length;
      const pageIds = ranked.slice(offset, offset + parseInt(limit)).map((j) => j.id);
      const pageRows = await JobPost.findAll({ where: { id: pageIds }, include: [include[0] && { ...include[0], where: undefined, required: false }, include[1]].filter(Boolean) });
      const byId = new Map(pageRows.map((r) => [r.id, r]));
      rows = pageIds.map((id) => byId.get(id)).filter(Boolean);
      aiMatches = allAi;
      if (sig) matches = scoreJobs(pool, skillsMap, sig);
    } else {
      ({ count, rows } = await JobPost.findAndCountAll({
        where,
        include,
        limit: parseInt(limit),
        offset,
        order: [
          ...(sort === 'deadline' ? [[sequelize.literal('"JobPost"."deadline" ASC NULLS LAST')]]
            : sort === 'salary' ? [[sequelize.literal('"JobPost"."salary_max" DESC NULLS LAST')]] : []),
          ['posted_at', 'DESC'],
        ],
        distinct: true,
      }));
      if (personalized) {
        const ids = rows.map((r) => r.id);
        const skillsMap = await loadJobSkills(ids);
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
      },
    });
  } catch (error) { next(error); }
};

// GET /api/jobs/:id — job detail
exports.getJobById = async (req, res, next) => {
  try {
    await closeExpiredJobs();
    const job = await JobPost.findByPk(req.params.id, {
      include: [
        { model: Skill, through: { attributes: [] }, attributes: ['id', 'name'] },
        { model: Company, attributes: ['id', 'name', 'logo_url', 'address', 'website', 'description'] },
        { model: User, as: 'creator', attributes: ['id', 'full_name'] },
      ],
    });
    if (!job) throw new AppError('Không tìm thấy tin tuyển dụng', 404);

    // Tin nháp / chờ duyệt / đã ẩn không được công khai: chỉ Admin, doanh nghiệp đăng tin, hoặc ứng viên đã ứng tuyển tin đó mới xem được
    if (!['OPEN', 'CLOSED'].includes(job.status)) {
      let allowed = req.userRoles?.includes('ADMIN') || false;
      if (!allowed && req.user && req.userRoles?.includes('EMPLOYER')) {
        const company = await Company.findOne({ where: { user_id: req.user.id }, attributes: ['id'] });
        allowed = !!company && company.id === job.company_id;
      }
      if (!allowed && req.user && req.userRoles?.includes('CANDIDATE')) {
        const profile = await CandidateProfile.findOne({ where: { user_id: req.user.id }, attributes: ['id'] });
        allowed = !!profile && !!(await Application.findOne({ where: { job_post_id: job.id, candidate_profile_id: profile.id }, attributes: ['id'] }));
      }
      if (!allowed) throw new AppError('Không tìm thấy tin tuyển dụng', 404);
    }

    // Chỉ tin đang công khai mới tính lượt xem
    if (job.status === 'OPEN') await job.increment('view_count');
    const aiCtx = await getAiCandidateContext(req);
    if (aiCtx) {
      const json = job.toJSON();
      json.ai_match = scoreJobByAi({ ...json, skills: json.Skills || [] }, aiCtx);
      return res.json({ success: true, data: json });
    }
    res.json({ success: true, data: job });
  } catch (error) { next(error); }
};

// POST /api/employer/jobs/parse-file — Đọc file JD bằng AI và trả về thông tin trích xuất
exports.parseJobFile = async (req, res, next) => {
  try {
    const allSkills = await Skill.findAll({ attributes: ['id', 'name'] });
    const extracted = await parseJobDescriptionFile(
      req.file,
      allSkills.map((s) => s.name)
    );

    const byName = new Map(allSkills.map((s) => [normName(s.name), s]));
    const matchedSkills = [
      ...new Set(
        (extracted.skills || [])
          .map((n) => byName.get(normName(n)))
          .filter(Boolean)
      ),
    ];

    res.json({
      success: true,
      data: {
        ...extracted,
        skills: matchedSkills.map((s) => ({ id: s.id, name: s.name })),
        skill_ids: matchedSkills.map((s) => s.id),
      },
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/employer/jobs — employer creates job post (hoặc lưu nháp khi is_draft = true)
exports.createEmployerJob = async (req, res, next) => {
  try {
    const { skill_ids, is_draft } = req.body;
    const saveAsDraft = Boolean(is_draft);
    const fields = pickJobFields(req.body);
    if (!fields.title || !String(fields.title).trim()) {
      throw new AppError('Vui lòng nhập tiêu đề công việc', 400);
    }
    if (fields.description === undefined || fields.description === null) {
      fields.description = '';
    }
    if (!saveAsDraft) {
      assertCompleteJob(fields);
    }
    if (!saveAsDraft || fields.deadline) {
      assertValidDeadline(fields.deadline);
    }
    assertValidSalary(fields);
    // Find company of this employer
    const company = await Company.findOne({ where: { user_id: req.user.id } });
    if (!company) throw new AppError('Vui lòng hoàn thiện hồ sơ doanh nghiệp trước', 400);
    if (!saveAsDraft && company.verification_status !== 'VERIFIED') {
      throw new AppError('Doanh nghiệp chưa được Admin xác thực nên chưa thể đăng tin (bạn có thể Lưu nháp trước)', 403);
    }

    const job = await JobPost.create({
      ...fields,
      post_type: 'PARTNER',
      created_by_user_id: req.user.id,
      company_id: company.id,
      status: saveAsDraft ? 'DRAFT' : 'PENDING_APPROVAL',
      posted_at: saveAsDraft ? null : new Date(),
    });

    if (skill_ids && skill_ids.length > 0) {
      const jobSkills = skill_ids.map(skill_id => ({ job_post_id: job.id, skill_id }));
      await JobPostSkill.bulkCreate(jobSkills, { ignoreDuplicates: true });
    }

    if (!saveAsDraft) {
      // Admin cần duyệt tin; nhà tuyển dụng nhận xác nhận đã gửi duyệt
      await notifyAdmins({
        type: 'JOB_PENDING',
        title: 'Tin tuyển dụng mới chờ duyệt',
        message: `${company.name} vừa đăng tin "${job.title}" và đang chờ bạn duyệt.`,
        link: '/admin/jobs',
        metadata: { job_post_id: job.id },
      });
      await createNotification({
        user_id: req.user.id,
        type: 'JOB_PENDING',
        title: 'Tin đã được gửi duyệt',
        message: `Tin "${job.title}" đang chờ Admin duyệt. Bạn sẽ nhận thông báo ngay khi có kết quả.`,
        link: '/employer/jobs',
        email: false,
        metadata: { job_post_id: job.id },
      });
    }

    res.status(201).json({
      success: true,
      data: job,
      message: saveAsDraft ? 'Đã lưu tin tuyển dụng vào bản nháp' : 'Đã tạo tin tuyển dụng và gửi duyệt',
    });
  } catch (error) { next(error); }
};

// PUT /api/employer/jobs/:id
exports.updateEmployerJob = async (req, res, next) => {
  try {
    const company = await Company.findOne({ where: { user_id: req.user.id } });
    if (!company) throw new AppError('Không tìm thấy hồ sơ doanh nghiệp', 404);
    const job = await JobPost.findOne({ where: { id: req.params.id, company_id: company.id } });
    if (!job) throw new AppError('Không tìm thấy tin tuyển dụng của bạn', 404);
    const { skill_ids, is_draft } = req.body;
    const updateData = pickJobFields(req.body);
    const oldDeadline = job.deadline ? job.deadline.toISOString() : '';
    const nextDeadline = updateData.deadline !== undefined ? updateData.deadline : job.deadline;

    // Gộp dữ liệu mới với dữ liệu hiện tại của tin để kiểm tra đầy đủ các trường bắt buộc
    const merged = {
      title: updateData.title !== undefined ? updateData.title : job.title,
      work_type: updateData.work_type !== undefined ? updateData.work_type : job.work_type,
      location: updateData.location !== undefined ? updateData.location : job.location,
      description: updateData.description !== undefined ? updateData.description : job.description,
    };
    if (!merged.title || !String(merged.title).trim()) {
      throw new AppError('Vui lòng nhập tiêu đề công việc', 400);
    }

    const publishingDraft = job.status === 'DRAFT' && is_draft === false;
    const targetIsDraft = is_draft === true || (job.status === 'DRAFT' && is_draft !== false);
    if (!targetIsDraft) {
      assertCompleteJob(merged);
    }

    // Kiểm tra hạn nộp nếu thay đổi hạn hoặc chuyển từ bản nháp sang đăng chính thức
    if (
      (updateData.deadline !== undefined && String(updateData.deadline ? new Date(updateData.deadline).toISOString() : '') !== oldDeadline)
      || publishingDraft
    ) {
      assertValidDeadline(nextDeadline);
    }
    assertValidSalary({ salary_min: updateData.salary_min ?? job.salary_min, salary_max: updateData.salary_max ?? job.salary_max });

    if (is_draft === true) {
      updateData.status = 'DRAFT';
    } else if (publishingDraft) {
      if (company.verification_status !== 'VERIFIED') {
        throw new AppError('Doanh nghiệp chưa được Admin xác thực nên chưa thể đăng tin', 403);
      }
      updateData.status = 'PENDING_APPROVAL';
      updateData.posted_at = new Date();
    }

    await job.update(updateData);
    if (skill_ids) {
      await JobPostSkill.destroy({ where: { job_post_id: job.id } });
      if (skill_ids.length > 0) {
        await JobPostSkill.bulkCreate(skill_ids.map(s => ({ job_post_id: job.id, skill_id: s })), { ignoreDuplicates: true });
      }
    }

    if (publishingDraft) {
      await notifyAdmins({
        type: 'JOB_PENDING',
        title: 'Tin tuyển dụng mới chờ duyệt',
        message: `${company.name} vừa gửi duyệt tin "${job.title}".`,
        link: '/admin/jobs',
        metadata: { job_post_id: job.id },
      });
      return res.json({ success: true, data: job, message: 'Đã gửi bản nháp để Admin duyệt' });
    }

    // Tin đã bị Admin từ chối (HIDDEN) mà được chỉnh sửa (không phải lưu nháp) → tự gửi duyệt lại
    let resubmitted = false;
    if (job.status === 'HIDDEN' && is_draft !== true) {
      await job.update({ status: 'PENDING_APPROVAL' });
      resubmitted = true;
      await notifyAdmins({
        type: 'JOB_PENDING',
        title: 'Tin tuyển dụng được gửi duyệt lại',
        message: `${company.name} đã chỉnh sửa tin "${job.title}" và gửi lại để bạn duyệt.`,
        link: '/admin/jobs',
        metadata: { job_post_id: job.id },
      });
    }
    res.json({
      success: true,
      data: job,
      message: is_draft === true
        ? 'Đã lưu vào bản nháp'
        : resubmitted
        ? 'Đã gửi lại tin để Admin duyệt'
        : 'Đã cập nhật tin tuyển dụng',
    });
  } catch (error) { next(error); }
};

// PUT /api/employer/jobs/:id/close — Đóng tin tuyển dụng
exports.closeEmployerJob = async (req, res, next) => {
  try {
    const company = await Company.findOne({ where: { user_id: req.user.id } });
    const job = await JobPost.findOne({ where: { id: req.params.id, company_id: company?.id } });
    if (!job) throw new AppError('Không tìm thấy tin tuyển dụng', 404);
    await job.update({ status: 'CLOSED' });
    res.json({ success: true, message: 'Đã đóng tin tuyển dụng' });
  } catch (error) { next(error); }
};

// DELETE /api/employer/jobs/:id — Xóa vĩnh viễn tin tuyển dụng
exports.deleteEmployerJob = async (req, res, next) => {
  try {
    const company = await Company.findOne({ where: { user_id: req.user.id } });
    const job = await JobPost.findOne({ where: { id: req.params.id, company_id: company?.id } });
    if (!job) throw new AppError('Không tìm thấy tin tuyển dụng', 404);

    await sequelize.transaction(async (t) => {
      const apps = await Application.findAll({
        where: { job_post_id: job.id },
        attributes: ['id'],
        transaction: t,
      });
      const appIds = apps.map((a) => a.id);
      if (appIds.length > 0) {
        await ApplicationStatusHistory.destroy({ where: { application_id: appIds }, transaction: t });
        await Application.destroy({ where: { id: appIds }, transaction: t });
      }
      await SavedJob.destroy({ where: { job_post_id: job.id }, transaction: t });
      await JobPostSkill.destroy({ where: { job_post_id: job.id }, transaction: t });
      await job.destroy({ transaction: t });
    });

    res.json({ success: true, message: 'Đã xóa tin tuyển dụng' });
  } catch (error) { next(error); }
};

// PUT /api/employer/jobs/:id/reopen — Mở lại tin tuyển dụng đã đóng
exports.reopenEmployerJob = async (req, res, next) => {
  try {
    const company = await Company.findOne({ where: { user_id: req.user.id } });
    if (!company) throw new AppError('Không tìm thấy hồ sơ doanh nghiệp', 404);
    if (company.verification_status !== 'VERIFIED') {
      throw new AppError('Doanh nghiệp chưa được Admin xác thực nên chưa thể mở lại tin', 403);
    }

    const job = await JobPost.findOne({ where: { id: req.params.id, company_id: company.id } });
    if (!job) throw new AppError('Không tìm thấy tin tuyển dụng', 404);
    if (job.status !== 'CLOSED') {
      throw new AppError('Chỉ có thể mở lại các tin đang ở trạng thái Đã đóng', 400);
    }
    assertCompleteJob(job);

    let nextDeadline = job.deadline;
    if (req.body.deadline !== undefined) {
      const raw = req.body.deadline;
      nextDeadline = raw && String(raw).trim() !== '' ? new Date(raw) : null;
    }

    if (nextDeadline && new Date(nextDeadline) < new Date()) {
      throw new AppError('Hạn nộp hồ sơ mới phải sau thời điểm hiện tại (hoặc chọn Không giới hạn)', 400);
    }

    // Tin chưa từng được Admin duyệt (đang chờ duyệt rồi bị đóng / hết hạn, hoặc bản nháp chưa gửi) thì không được tự lên OPEN:
    // mở lại = gửi duyệt. Tin đã duyệt từ trước thì mở lại ngay.
    const needsApproval = !job.approved_at;
    await job.update({
      status: needsApproval ? 'PENDING_APPROVAL' : 'OPEN',
      deadline: nextDeadline,
      posted_at: job.posted_at || new Date(),
    });
    if (needsApproval) {
      await notifyAdmins({
        type: 'JOB_PENDING',
        title: 'Tin tuyển dụng mới chờ duyệt',
        message: `${company.name} vừa mở lại tin "${job.title}" và đang chờ bạn duyệt.`,
        link: '/admin/jobs',
        metadata: { job_post_id: job.id },
      });
    }

    res.json({
      success: true,
      data: job,
      message: needsApproval
        ? 'Tin này chưa từng được Admin duyệt nên đã được gửi duyệt, sẽ hiển thị sau khi được duyệt'
        : 'Đã mở lại tin tuyển dụng thành công',
    });
  } catch (error) { next(error); }
};

// POST /api/employer/jobs/:id/duplicate — Nhân bản nhanh một tin tuyển dụng
exports.duplicateEmployerJob = async (req, res, next) => {
  try {
    const company = await Company.findOne({ where: { user_id: req.user.id } });
    if (!company) throw new AppError('Không tìm thấy hồ sơ doanh nghiệp', 404);
    const source = await JobPost.findOne({
      where: { id: req.params.id, company_id: company.id },
      include: [{ model: Skill, through: { attributes: [] }, attributes: ['id'] }],
    });
    if (!source) throw new AppError('Không tìm thấy tin tuyển dụng gốc', 404);

    const saveAsDraft = req.body.is_draft !== undefined ? Boolean(req.body.is_draft) : true;
    if (!saveAsDraft) {
      assertCompleteJob(source);
      if (company.verification_status !== 'VERIFIED') {
        throw new AppError('Doanh nghiệp chưa được Admin xác thực nên chưa thể đăng tin', 403);
      }
    }

    const validFutureDeadline = source.deadline && new Date(source.deadline) > new Date() ? source.deadline : null;
    const cloned = await JobPost.create({
      title: req.body.title?.trim() || `${source.title} (Bản sao)`,
      description: source.description,
      requirements: source.requirements,
      benefits: source.benefits,
      work_type: source.work_type,
      location: source.location,
      work_address: source.work_address,
      working_time: source.working_time,
      experience: source.experience,
      position_level: source.position_level,
      salary_min: source.salary_min,
      salary_max: source.salary_max,
      quantity: source.quantity || 1,
      deadline: validFutureDeadline,
      post_type: 'PARTNER',
      created_by_user_id: req.user.id,
      company_id: company.id,
      status: saveAsDraft ? 'DRAFT' : 'PENDING_APPROVAL',
      posted_at: saveAsDraft ? null : new Date(),
    });

    const skillIds = (source.Skills || []).map((s) => s.id);
    if (skillIds.length > 0) {
      await JobPostSkill.bulkCreate(
        skillIds.map((skill_id) => ({ job_post_id: cloned.id, skill_id })),
        { ignoreDuplicates: true },
      );
    }

    res.status(201).json({
      success: true,
      data: cloned,
      message: saveAsDraft ? 'Đã nhân bản tin vào Bản nháp' : 'Đã nhân bản tin và gửi duyệt',
    });
  } catch (error) { next(error); }
};

// Số hồ sơ đã nhận / số hồ sơ chưa xem của một tin (tính ngay trong truy vấn)
const applicationCount = (extraCondition = '') => sequelize.literal(
  `(SELECT COUNT(*) FROM applications AS a WHERE a.job_post_id = "JobPost"."id"${extraCondition})`
);
const COUNT_ATTRIBUTES = [
  [applicationCount(), 'application_count'],
  [applicationCount(` AND a.status = 'PENDING'`), 'pending_count'],
];

// GET /api/employer/jobs — employer's own jobs
exports.getEmployerJobs = async (req, res, next) => {
  try {
    await closeExpiredJobs();
    const company = await Company.findOne({ where: { user_id: req.user.id } });
    if (!company) return res.json({ success: true, data: [] });
    const jobs = await JobPost.findAll({
      where: { company_id: company.id },
      attributes: { include: COUNT_ATTRIBUTES },
      include: [{ model: Skill, through: { attributes: [] }, attributes: ['id', 'name'] }],
      order: [['created_at', 'DESC']],
    });
    res.json({ success: true, data: jobs });
  } catch (error) { next(error); }
};

// GET /api/employer/jobs/:id — xem một tin của chính mình (mọi trạng thái, không tăng lượt xem)
exports.getEmployerJobById = async (req, res, next) => {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw new AppError('Không tìm thấy tin tuyển dụng', 404);
    await closeExpiredJobs();
    const company = await Company.findOne({ where: { user_id: req.user.id } });
    if (!company) throw new AppError('Không tìm thấy hồ sơ doanh nghiệp', 404);
    const job = await JobPost.findOne({
      where: { id: req.params.id, company_id: company.id },
      attributes: { include: COUNT_ATTRIBUTES },
      include: [
        { model: Skill, through: { attributes: [] }, attributes: ['id', 'name'] },
        { model: Company, attributes: ['id', 'name', 'logo_url', 'address', 'website', 'description'] },
      ],
    });
    if (!job) throw new AppError('Không tìm thấy tin tuyển dụng', 404);
    res.json({ success: true, data: job });
  } catch (error) { next(error); }
};

// POST /api/admin/jobs — admin creates internal job post
exports.createAdminJob = async (req, res, next) => {
  try {
    const { skill_ids } = req.body;
    const fields = pickJobFields(req.body);
    assertValidDeadline(fields.deadline);
    assertValidSalary(fields);
    const job = await JobPost.create({
      ...fields,
      post_type: 'INTERNAL',
      created_by_user_id: req.user.id,
      status: 'OPEN',
      posted_at: new Date(),
      approved_at: new Date(), // Admin tự đăng nên coi như đã duyệt
    });
    if (skill_ids && skill_ids.length > 0) {
      await JobPostSkill.bulkCreate(skill_ids.map(s => ({ job_post_id: job.id, skill_id: s })), { ignoreDuplicates: true });
    }
    res.status(201).json({ success: true, data: job });
  } catch (error) { next(error); }
};

// GET /api/admin/jobs — all jobs (admin)
exports.getAdminJobs = async (req, res, next) => {
  try {
    await closeExpiredJobs();
    const { post_type, status } = req.query;
    const where = {};
    if (post_type) where.post_type = post_type;
    if (status) where.status = status;
    const jobs = await JobPost.findAll({
      where,
      include: [
        { model: Skill, through: { attributes: [] }, attributes: ['id', 'name'] },
        { model: Company, attributes: ['id', 'name', 'logo_url', 'address'] },
        { model: User, as: 'creator', attributes: ['id', 'full_name', 'email'] },
      ],
      order: [['created_at', 'DESC']],
    });
    res.json({ success: true, data: jobs });
  } catch (error) { next(error); }
};

// PUT /api/admin/jobs/:id/approve — admin approves a PARTNER job
exports.approveJob = async (req, res, next) => {
  try {
    const job = await JobPost.findByPk(req.params.id);
    if (!job) throw new AppError('Không tìm thấy tin tuyển dụng', 404);
    if (job.post_type !== 'PARTNER') throw new AppError('Chỉ tin của doanh nghiệp đối tác mới cần duyệt', 400);
    await job.update({ status: 'OPEN', approved_at: new Date() });
    await createNotification({
      user_id: job.created_by_user_id,
      type: 'JOB_APPROVED',
      title: 'Tin tuyển dụng đã được duyệt',
      message: `Tin "${job.title}" đã được duyệt và đang hiển thị cho ứng viên.`,
      link: '/employer/jobs',
      metadata: { job_post_id: job.id },
    });
    res.json({ success: true, message: 'Tin tuyển dụng đã được duyệt', data: job });
  } catch (error) { next(error); }
};

// PUT /api/admin/jobs/:id/reject — admin rejects a PARTNER job
exports.rejectJob = async (req, res, next) => {
  try {
    const { reason } = req.body;
    const job = await JobPost.findByPk(req.params.id);
    if (!job) throw new AppError('Không tìm thấy tin tuyển dụng', 404);
    if (job.post_type !== 'PARTNER') throw new AppError('Chỉ tin của doanh nghiệp đối tác mới có thể từ chối', 400);
    await job.update({ status: 'HIDDEN' });
    await createNotification({
      user_id: job.created_by_user_id,
      type: 'JOB_REJECTED',
      title: 'Tin tuyển dụng bị từ chối',
      message: `Tin "${job.title}" chưa được duyệt${reason ? `. Lý do: ${reason}` : ''}. Bạn có thể chỉnh sửa nội dung rồi gửi lại.`,
      link: '/employer/jobs',
      metadata: { job_post_id: job.id },
    });
    res.json({ success: true, message: 'Tin tuyển dụng đã bị từ chối', data: job });
  } catch (error) { next(error); }
};
