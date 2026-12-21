const { sequelize, Project, Workspace, WorkspaceMember, WorkspaceColumn, User, CandidateProfile, ProjectJob, ProjectApplication, Skill, Payment } = require('../models');
const { Op } = require('sequelize');
const AppError = require('../utils/AppError');
const { logActivity } = require('../utils/activityLogger');
const { getWorkspaceAccess, assertWorkspaceOpen } = require('../utils/workspaceAccess');
const { createNotification } = require('./notificationController');

// Ngày (YYYY-MM-DD) theo giờ máy chủ, dùng để so sánh với các cột DATEONLY
const toDateStr = (d) => {
  if (!d) return null;
  if (typeof d === 'string') return d.slice(0, 10);
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

// Ràng buộc dữ liệu: ngày kết thúc dự án không được trước ngày bắt đầu
const assertEndNotBeforeStart = (start, end, label) => {
  const s = toDateStr(start);
  const e = toDateStr(end);
  if (s && e && e < s) throw new AppError(`${label} không được trước ngày bắt đầu dự án (${s.split('-').reverse().join('/')})`, 400);
};

// POST /api/admin/projects
exports.createProject = async (req, res, next) => {
  try {
    const { name, description, expected_end_date } = req.body;

    // Dự án bắt đầu từ hôm nay nên hạn hoàn thành dự kiến không thể ở quá khứ
    assertEndNotBeforeStart(new Date(), expected_end_date, 'Hạn hoàn thành dự kiến');

    const project = await Project.create({
      name,
      description,
      expected_end_date,
      start_date: new Date(),
      status: 'RECRUITING',
      completion_rate: 0,
      created_by_user_id: req.user.id
    });

    // Auto-create workspace for project
    const workspace = await Workspace.create({
      project_id: project.id,
      name: `WS - ${name}`,
      status: 'ACTIVE'
    });

    await logActivity(req, {
      action: 'PROJECT_CREATED',
      entity_type: 'project',
      entity_id: project.id,
      entity_name: name,
      description: `Tạo dự án mới "${name}"`,
      metadata: { workspace_id: workspace.id },
    });

    res.status(201).json({ success: true, data: { project, workspace } });
  } catch (error) { next(error); }
};

// POST /api/admin/projects/:id/workspace — khởi tạo Workspace cho dự án (UC 3.3.3.16)
// Dự án đã có Workspace thì trả về Workspace hiện tại (tình huống thay thế a), không tạo trùng
exports.createProjectWorkspace = async (req, res, next) => {
  try {
    const project = await Project.findByPk(req.params.id);
    if (!project) throw new AppError('Không tìm thấy dự án', 404);

    const [workspace, created] = await Workspace.findOrCreate({
      where: { project_id: project.id },
      defaults: { name: `WS - ${project.name}`, status: 'ACTIVE' },
    });

    if (created) {
      await logActivity(req, {
        action: 'PROJECT_UPDATED',
        entity_type: 'project',
        entity_id: project.id,
        entity_name: project.name,
        description: `Khởi tạo Workspace cho dự án "${project.name}"`,
        metadata: { workspace_id: workspace.id },
      });
    }

    res.status(created ? 201 : 200).json({
      success: true,
      existed: !created,
      message: created ? 'Đã khởi tạo Workspace cho dự án' : 'Dự án đã có Workspace',
      data: workspace,
    });
  } catch (error) { next(error); }
};

// Tình hình thanh toán thù lao theo dự án: bao nhiêu thành viên đã được trả / chưa trả, tổng tiền, và số công việc chưa xong
const emptyPaymentSummary = () => ({ members: 0, paid: 0, pending: 0, failed: 0, none: 0, total_amount: 0, paid_amount: 0, open_tasks: 0 });
async function paymentSummaries(projectIds) {
  const map = new Map();
  if (!projectIds.length) return map;
  const [rows, taskRows] = await Promise.all([
    sequelize.query(
      `SELECT w.project_id AS pid,
              COUNT(wm.id) AS members,
              COUNT(wm.id) FILTER (WHERE pay.status = 'PAID') AS paid,
              COUNT(wm.id) FILTER (WHERE pay.status IN ('PENDING', 'PROCESSING')) AS pending,
              COUNT(wm.id) FILTER (WHERE pay.status = 'FAILED') AS failed,
              COUNT(wm.id) FILTER (WHERE pay.id IS NULL) AS none,
              COALESCE(SUM(pay.amount), 0) AS total_amount,
              COALESCE(SUM(pay.amount) FILTER (WHERE pay.status = 'PAID'), 0) AS paid_amount
         FROM workspaces w
         JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.status IN ('ACTIVE', 'COMPLETED')
         LEFT JOIN payments pay ON pay.workspace_member_id = wm.id
        WHERE w.project_id IN (:ids)
        GROUP BY w.project_id`,
      { replacements: { ids: projectIds }, type: sequelize.QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT w.project_id AS pid, COUNT(*) AS open_tasks
         FROM tasks t JOIN workspaces w ON w.id = t.workspace_id
        WHERE w.project_id IN (:ids) AND t.status NOT IN ('DONE', 'CANCELLED')
        GROUP BY w.project_id`,
      { replacements: { ids: projectIds }, type: sequelize.QueryTypes.SELECT }
    ),
  ]);
  const openBy = new Map(taskRows.map((r) => [r.pid, Number(r.open_tasks)]));
  for (const r of rows) {
    map.set(r.pid, {
      members: Number(r.members), paid: Number(r.paid), pending: Number(r.pending), failed: Number(r.failed), none: Number(r.none),
      total_amount: Number(r.total_amount), paid_amount: Number(r.paid_amount), open_tasks: openBy.get(r.pid) || 0,
    });
  }
  for (const [pid, n] of openBy) if (!map.has(pid)) map.set(pid, { ...emptyPaymentSummary(), open_tasks: n });
  return map;
}

// Tình hình chấm điểm năng lực theo dự án: bao nhiêu thành viên đã được chấm (để nhắc Admin chấm sau khi đóng dự án)
async function evaluationSummaries(projectIds) {
  const map = new Map();
  if (!projectIds.length) return map;
  const rows = await sequelize.query(
    `SELECT w.project_id AS pid, COUNT(wm.id) AS members, COUNT(ce.id) AS evaluated
       FROM workspaces w
       JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.status IN ('ACTIVE', 'COMPLETED')
       LEFT JOIN candidate_evaluations ce ON ce.workspace_member_id = wm.id
      WHERE w.project_id IN (:ids)
      GROUP BY w.project_id`,
    { replacements: { ids: projectIds }, type: sequelize.QueryTypes.SELECT }
  );
  rows.forEach((r) => map.set(r.pid, { members: Number(r.members), evaluated: Number(r.evaluated) }));
  return map;
}

// Tình hình hồ sơ ứng tuyển theo dự án: tổng số hồ sơ, hồ sơ chờ duyệt, xin dời lịch phỏng vấn, đã trúng tuyển
const emptyApplicationSummary = () => ({ total: 0, pending: 0, reschedule: 0, accepted: 0 });
async function applicationSummaries(projectIds) {
  const map = new Map();
  if (!projectIds.length) return map;
  const rows = await sequelize.query(
    `SELECT pj.project_id AS pid,
            COUNT(pa.id) AS total,
            COUNT(pa.id) FILTER (WHERE pa.status = 'PENDING') AS pending,
            COUNT(pa.id) FILTER (WHERE pa.status = 'INTERVIEW' AND pa.interview_response = 'RESCHEDULE_REQUESTED') AS reschedule,
            COUNT(pa.id) FILTER (WHERE pa.status = 'ACCEPTED') AS accepted
       FROM project_jobs pj
       JOIN project_applications pa ON pa.project_job_id = pj.id
      WHERE pj.project_id IN (:ids)
      GROUP BY pj.project_id`,
    { replacements: { ids: projectIds }, type: sequelize.QueryTypes.SELECT }
  );
  rows.forEach((r) => map.set(r.pid, {
    total: Number(r.total),
    pending: Number(r.pending),
    reschedule: Number(r.reschedule),
    accepted: Number(r.accepted),
  }));
  return map;
}

// GET /api/admin/projects
exports.getProjects = async (req, res, next) => {
  try {
    const projects = await Project.findAll({
      include: [
        { model: Workspace, attributes: ['id', 'status'] },
        {
          model: ProjectJob,
          include: [{ model: Skill, through: { attributes: [] }, attributes: ['id', 'name'] }]
        }
      ],
      order: [['created_at', 'DESC']]
    });
    const ids = projects.map((p) => p.id);
    const [summaries, evaluations, applications] = await Promise.all([
      paymentSummaries(ids),
      evaluationSummaries(ids),
      applicationSummaries(ids),
    ]);
    res.json({
      success: true,
      data: projects.map((p) => ({
        ...p.toJSON(),
        payment_summary: summaries.get(p.id) || emptyPaymentSummary(),
        evaluation_summary: evaluations.get(p.id) || { members: 0, evaluated: 0 },
        application_summary: applications.get(p.id) || emptyApplicationSummary(),
      })),
    });
  } catch (error) { next(error); }
};

// GET /api/admin/projects/:id
exports.getProjectById = async (req, res, next) => {
  try {
    const project = await Project.findByPk(req.params.id, {
      include: [
        { model: Workspace },
        { 
          model: ProjectJob, 
          include: [{ model: Skill, through: { attributes: [] }, attributes: ['id', 'name'] }] 
        }
      ]
    });
    if (!project) throw new AppError('Không tìm thấy dự án', 404);
    res.json({ success: true, data: project });
  } catch (error) { next(error); }
};

// PUT /api/admin/projects/:id
exports.updateProject = async (req, res, next) => {
  try {
    const project = await Project.findByPk(req.params.id);
    if (!project) throw new AppError('Không tìm thấy dự án', 404);

    // Chỉ nhận các trường cho phép sửa (không nhận id, người tạo, tỷ lệ hoàn thành do hệ thống tính...)
    const data = {};
    ['name', 'description', 'status', 'start_date', 'expected_end_date', 'actual_end_date']
      .forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });

    // Ngày kết thúc không được trước ngày bắt đầu (chỉ kiểm tra khi có sửa ngày, không chặn các thay đổi khác)
    const start = data.start_date ?? project.start_date;
    if (data.status === 'COMPLETED' && !data.actual_end_date && !project.actual_end_date) {
      const today = toDateStr(new Date());
      const startStr = toDateStr(start);
      data.actual_end_date = startStr && today < startStr ? startStr : today;
    }
    if (data.start_date !== undefined || data.expected_end_date !== undefined) {
      assertEndNotBeforeStart(start, data.expected_end_date ?? project.expected_end_date, 'Hạn hoàn thành dự kiến');
    }
    if (data.start_date !== undefined || data.actual_end_date !== undefined) {
      assertEndNotBeforeStart(start, data.actual_end_date ?? project.actual_end_date, 'Ngày kết thúc thực tế');
    }

    const oldStatus = project.status;
    await project.update(data);

    const workspace = await Workspace.findOne({ where: { project_id: project.id } });

    await logActivity(req, {
      action: req.body.status === 'COMPLETED' || req.body.status === 'CANCELLED' ? 'PROJECT_CLOSED' : 'PROJECT_UPDATED',
      entity_type: 'project',
      entity_id: project.id,
      entity_name: project.name,
      description: `Cập nhật dự án "${project.name}"` + (req.body.status && req.body.status !== oldStatus ? ` (Trạng thái: ${req.body.status})` : ''),
      metadata: { workspace_id: workspace?.id },
    });

    // Tự động khởi tạo yêu cầu thanh toán thù lao khi nghiệm thu hoàn thành dự án
    let autoCreatedPayments = 0;
    if (data.status === 'COMPLETED' && oldStatus !== 'COMPLETED' && workspace) {
      const members = await WorkspaceMember.findAll({
        where: { workspace_id: workspace.id, status: { [Op.in]: ['ACTIVE', 'COMPLETED'] } },
        include: [
          { model: CandidateProfile, include: [{ model: User, attributes: ['id', 'full_name'] }] },
          { model: ProjectJob, attributes: ['id', 'title', 'budget'] },
          { model: Payment, attributes: ['id', 'status'] },
        ],
      });

      for (const m of members) {
        const existingPayment = (m.Payments || [])[0] || null;
        if (existingPayment && ['PENDING', 'PROCESSING', 'PAID'].includes(existingPayment.status)) continue;

        const jobBudget = Number(m.ProjectJob?.budget) || 0;
        if (jobBudget < 1000) continue;

        const payment = existingPayment
          ? await existingPayment.update({
              amount: jobBudget,
              payment_method: 'VIETQR',
              status: 'PENDING',
              transaction_code: null,
              paid_at: null,
              proof_image_url: null,
            })
          : await Payment.create({
              workspace_member_id: m.id,
              amount: jobBudget,
              payment_method: 'VIETQR',
              status: 'PENDING',
            });
        autoCreatedPayments += 1;

        const u = m.CandidateProfile?.User;
        if (u) {
          await logActivity(req, {
            action: 'PAYMENT_CREATED',
            entity_type: 'payment',
            entity_id: payment.id,
            entity_name: `Thanh toán ${jobBudget.toLocaleString('vi-VN')}đ cho ${u.full_name}`,
            description: `Tự động tạo thanh toán ${jobBudget.toLocaleString('vi-VN')} VND cho ${u.full_name} khi nghiệm thu dự án "${project.name}"`,
            metadata: { workspace_member_id: m.id, workspace_id: workspace.id },
          });
          await createNotification({
            user_id: u.id,
            type: 'PAYMENT_UPDATE',
            title: 'Dự án hoàn thành — Có khoản thanh toán mới',
            message: `Dự án "${project.name}" đã được nghiệm thu hoàn thành. Khoản thù lao ${jobBudget.toLocaleString('vi-VN')}đ đang được chuẩn bị thanh toán cho bạn.`,
            link: '/candidate/profile?tab=payment',
            metadata: { payment_id: payment.id },
          });
        }
      }
    }

    // Dự án kết thúc (nghiệm thu / hủy): đóng Workspace để chỉ còn xem lại, thành viên chuyển sang "đã hoàn thành"
    // (ứng viên thấy dự án ở mục "Đã kết thúc"). Mở lại dự án thì Workspace và thành viên hoạt động lại.
    const ENDED = ['COMPLETED', 'CANCELLED'];
    if (workspace && data.status && ENDED.includes(data.status) !== ENDED.includes(oldStatus)) {
      const ending = ENDED.includes(data.status);
      await workspace.update({ status: ending ? 'CLOSED' : 'ACTIVE' });
      await WorkspaceMember.update(
        { status: ending ? 'COMPLETED' : 'ACTIVE' },
        { where: { workspace_id: workspace.id, status: ending ? 'ACTIVE' : 'COMPLETED' } },
      );
    }

    res.json({ success: true, data: project, auto_created_payments: autoCreatedPayments, workspace_id: workspace?.id || null });
  } catch (error) { next(error); }
};

// POST /api/admin/projects/:id/close — Đóng dự án (nghiệm thu hoàn thành) và chuyển sang luồng thanh toán:
// tự khởi tạo khoản thù lao cho từng thành viên theo mức thù lao vị trí. Còn công việc chưa xong thì phải xác nhận (force).
exports.closeProject = async (req, res, next) => {
  try {
    const project = await Project.findByPk(req.params.id);
    if (!project) throw new AppError('Không tìm thấy dự án', 404);
    if (project.status === 'COMPLETED') throw new AppError('Dự án đã được đóng và nghiệm thu trước đó', 400);
    if (project.status === 'CANCELLED') throw new AppError('Dự án đã bị hủy nên không thể đóng', 400);
    const workspace = await Workspace.findOne({ where: { project_id: project.id } });
    if (!workspace) throw new AppError('Dự án chưa có Workspace nên chưa có thành viên để thanh toán', 400);

    const [{ n }] = await sequelize.query(
      "SELECT COUNT(*)::int AS n FROM tasks WHERE workspace_id = :w AND status NOT IN ('DONE', 'CANCELLED')",
      { replacements: { w: workspace.id }, type: sequelize.QueryTypes.SELECT }
    );
    if (n > 0 && !req.body?.force) {
      throw new AppError(`Dự án còn ${n} công việc chưa hoàn thành`, 409, 'OPEN_TASKS');
    }

    req.body = { status: 'COMPLETED' };
    return exports.updateProject(req, res, next);
  } catch (error) { next(error); }
};

// DELETE /api/admin/projects/:id
exports.deleteProject = async (req, res, next) => {
  try {
    const project = await Project.findByPk(req.params.id);
    if (!project) throw new AppError('Không tìm thấy dự án', 404);
    
    await project.destroy();

    await logActivity(req, {
      action: 'PROJECT_DELETED',
      entity_type: 'project',
      entity_id: project.id,
      entity_name: project.name,
      description: `Đã xóa dự án "${project.name}"`,
    });

    res.json({ success: true, message: 'Đã xóa dự án thành công' });
  } catch (error) { 
    if (error.name === 'SequelizeForeignKeyConstraintError') {
      return next(new AppError('Dự án đã có dữ liệu, hãy chuyển sang "Đã hủy" thay vì xóa', 400));
    }
    next(error); 
  }
};

// Danh sách hồ sơ đã trúng tuyển (ACCEPTED) vào các vị trí của dự án
const getAcceptedApplications = (projectId, candidateProfileId) => ProjectApplication.findAll({
  where: { status: 'ACCEPTED', ...(candidateProfileId && { candidate_profile_id: candidateProfileId }) },
  include: [
    { model: ProjectJob, where: { project_id: projectId }, attributes: ['id', 'title'] },
    {
      model: CandidateProfile,
      attributes: ['id', 'professional_title', 'avatar_url'],
      include: [{ model: User, attributes: ['full_name', 'email'] }]
    }
  ],
  order: [['updated_at', 'DESC']]
});

// GET /api/workspaces/:id/eligible-candidates — ứng viên trúng tuyển chưa có trong workspace
exports.getEligibleCandidates = async (req, res, next) => {
  try {
    const workspace = await Workspace.findByPk(req.params.id);
    if (!workspace) throw new AppError('Không tìm thấy Workspace', 404);

    const [applications, activeMembers] = await Promise.all([
      getAcceptedApplications(workspace.project_id),
      WorkspaceMember.findAll({ where: { workspace_id: workspace.id, status: 'ACTIVE' }, attributes: ['candidate_profile_id'] })
    ]);
    const activeIds = new Set(activeMembers.map(m => m.candidate_profile_id));

    // Mỗi ứng viên chỉ hiện 1 lần (lấy hồ sơ trúng tuyển gần nhất)
    const seen = new Set();
    const candidates = [];
    for (const app of applications) {
      if (activeIds.has(app.candidate_profile_id) || seen.has(app.candidate_profile_id)) continue;
      seen.add(app.candidate_profile_id);
      candidates.push({
        candidate_profile_id: app.candidate_profile_id,
        project_job_id: app.project_job_id,
        job_title: app.ProjectJob?.title,
        full_name: app.CandidateProfile?.User?.full_name,
        email: app.CandidateProfile?.User?.email,
        professional_title: app.CandidateProfile?.professional_title,
      });
    }

    res.json({ success: true, data: candidates });
  } catch (error) { next(error); }
};

// POST /api/workspaces/:id/members (Admin)
exports.addWorkspaceMember = async (req, res, next) => {
  try {
    const { candidate_profile_id, project_job_id, role } = req.body;
    if (role && !ASSIGNABLE_ROLES.includes(role)) throw new AppError('Vai trò không hợp lệ (chỉ có Lead hoặc Thành viên)', 400);
    const workspace = await Workspace.findByPk(req.params.id);
    if (!workspace) throw new AppError('Không tìm thấy Workspace', 404);
    assertWorkspaceOpen(workspace);

    // Chỉ cho phép thêm ứng viên đã trúng tuyển vào dự án này
    const accepted = await getAcceptedApplications(workspace.project_id, candidate_profile_id);
    if (!accepted.length) {
      throw new AppError('Ứng viên không hợp lệ: chưa trúng tuyển vào dự án này', 400);
    }
    const jobId = project_job_id && accepted.some(a => a.project_job_id === project_job_id)
      ? project_job_id
      : accepted[0].project_job_id;

    const existing = await WorkspaceMember.findOne({
      where: { workspace_id: workspace.id, candidate_profile_id }
    });
    if (existing?.status === 'ACTIVE') throw new AppError('Thành viên này đã có trong không gian làm việc', 409);

    // Thành viên từng bị xóa/đã kết thúc → kích hoạt lại thay vì tạo bản ghi mới
    const member = existing
      ? await existing.update({ status: 'ACTIVE', role: role || 'MEMBER', project_job_id: jobId, joined_at: new Date() })
      : await WorkspaceMember.create({
          workspace_id: workspace.id,
          candidate_profile_id,
          project_job_id: jobId,
          role: role || 'MEMBER',
          status: 'ACTIVE',
          joined_at: new Date()
        }).catch((err) => {
          // Hai yêu cầu thêm cùng lúc: ràng buộc unique của DB chặn bản ghi thứ hai
          if (err.name === 'SequelizeUniqueConstraintError') throw new AppError('Thành viên này đã có trong không gian làm việc', 409);
          throw err;
        });

    const cp = await CandidateProfile.findByPk(candidate_profile_id, { include: [{ model: User, attributes: ['id', 'full_name'] }] });
    const u = cp?.User;

    if (u) {
      await logActivity(req, {
        action: 'WORKSPACE_MEMBER_ADDED',
        entity_type: 'workspace_member',
        entity_id: member.id,
        entity_name: u.full_name,
        description: `Đã thêm ${u.full_name} vào workspace`,
        metadata: { workspace_id: workspace.id, user_id: u.id },
        notify_user_ids: [u.id],
        notify_link: `/candidate/workspaces/${workspace.id}`,
      });
    }

    res.status(201).json({ success: true, data: member });
  } catch (error) { next(error); }
};

// GET /api/workspaces/:id — (Admin and Members can view)
exports.getWorkspaceDetail = async (req, res, next) => {
  try {
    const workspace = await Workspace.findByPk(req.params.id, {
      include: [
        // Chủ dự án (Admin tạo dự án): hiện ở tab Thành viên để thành viên nhắn tin khi cần
        { model: Project, include: [{ model: User, as: 'creator', attributes: ['id', 'full_name', 'avatar_url'] }] },
        { model: WorkspaceColumn, as: 'Columns', separate: true, order: [['position', 'ASC'], ['created_at', 'ASC']] },
        {
          model: WorkspaceMember,
          include: [
            {
              model: CandidateProfile,
              attributes: ['id', 'professional_title', 'avatar_url', 'user_id'],
              include: [{ model: User, attributes: ['id', 'full_name', 'email', 'avatar_url'] }]
            },
            { model: ProjectJob, attributes: ['id', 'title', 'budget'] }
          ],
          where: { status: 'ACTIVE' },
          required: false
        }
      ]
    });
    if (!workspace) throw new AppError('Không tìm thấy Workspace', 404);

    // Verify access
    if (!req.userRoles?.includes('ADMIN')) {
      const profile = await CandidateProfile.findOne({ where: { user_id: req.user.id } });
      if (!profile) throw new AppError('Bạn không có quyền truy cập', 403);
      
      const myMember = workspace.WorkspaceMembers.find(m => m.candidate_profile_id === profile.id);
      if (!myMember) throw new AppError('Bạn không phải thành viên của Workspace này', 403);

      const workspaceData = workspace.toJSON();
      workspaceData.myRole = myMember.role; // LEAD | MEMBER
      workspaceData.myMemberId = myMember.id;
      res.json({ success: true, data: workspaceData });
    } else {
      const workspaceData = workspace.toJSON();
      workspaceData.myRole = 'ADMIN';
      workspaceData.myMemberId = null;
      res.json({ success: true, data: workspaceData });
    }
  } catch (error) { next(error); }
};

// DELETE /api/workspaces/:workspaceId/members/:memberId (chỉ Admin — chủ dự án)
exports.removeWorkspaceMember = async (req, res, next) => {
  try {
    const access = await getWorkspaceAccess(req, req.params.workspaceId);
    if (!access.canManageMembers) throw new AppError('Chỉ Admin mới có quyền xóa thành viên khỏi Workspace', 403);
    assertWorkspaceOpen(access.workspace);

    const member = await WorkspaceMember.findOne({
      where: { id: req.params.memberId, workspace_id: req.params.workspaceId, status: 'ACTIVE' },
      include: [{ model: CandidateProfile, include: [{ model: User, attributes: ['id', 'full_name'] }] }]
    });
    if (!member) throw new AppError('Không tìm thấy thành viên', 404);

    await member.update({ status: 'REMOVED' });

    const u = member.CandidateProfile?.User;

    // Gỡ thành viên khỏi các task chưa nghiệm thu (task đã Hoàn thành giữ nguyên để làm lịch sử).
    // Task đang làm / chờ duyệt mà không còn ai thực hiện thì đưa về "Cần làm".
    const { Task, TaskAssignee, TaskActivity } = require('../models');
    const assigned = await TaskAssignee.findAll({
      where: { workspace_member_id: member.id },
      include: [{ model: Task, attributes: ['id', 'status', 'workspace_id'] }]
    });
    for (const a of assigned) {
      const task = a.Task;
      if (!task || task.status === 'DONE') continue;
      await TaskAssignee.destroy({ where: { task_id: task.id, workspace_member_id: member.id } });
      const remaining = await TaskAssignee.count({ where: { task_id: task.id } });
      let description = `Gỡ ${u?.full_name || 'thành viên'} khỏi task do rời Workspace`;
      if (!remaining && task.status !== 'TODO') {
        const maxPos = await Task.max('position', { where: { workspace_id: task.workspace_id, status: 'TODO' } });
        await task.update({ status: 'TODO', review_status: 'PENDING', position: (maxPos ?? -1) + 1 });
        description += ', task được đưa về "Cần làm"';
      }
      await TaskActivity.create({
        task_id: task.id,
        workspace_member_id: access.member?.id || null,
        action: 'ASSIGNED',
        description,
      }).catch(() => {});
    }
    if (u) {
      await logActivity(req, {
        action: 'WORKSPACE_MEMBER_REMOVED',
        entity_type: 'workspace_member',
        entity_id: member.id,
        entity_name: u.full_name,
        description: `Đã xóa ${u.full_name} khỏi workspace`,
        metadata: { workspace_id: req.params.workspaceId, user_id: u.id },
        notify_user_ids: [u.id],
        notify_link: '/candidate/workspaces', // đã bị gỡ nên không vào được workspace đó nữa: đưa về danh sách workspace của mình
      });
    }

    res.json({ success: true, message: 'Đã gỡ thành viên khỏi Workspace' });
  } catch (error) { next(error); }
};

// PUT /api/workspaces/:workspaceId/members/:memberId/role
// Vai trò trong Workspace: Admin (chủ) cử Lead để phân chia công việc; còn lại là Thành viên.
const ASSIGNABLE_ROLES = ['LEAD', 'MEMBER'];
const ROLE_VI = { LEAD: 'Lead', MEMBER: 'Thành viên' };
const ROLE_HINT = {
  LEAD: 'Bạn có thể tạo task, phân công việc cho thành viên, chỉnh sửa, nghiệm thu công việc và bình luận trong task.',
  MEMBER: 'Bạn thực hiện các task được giao, nộp sản phẩm và phản hồi bình luận của Lead/Admin trong task của mình.',
};

exports.updateMemberRole = async (req, res, next) => {
  try {
    const { role } = req.body;
    if (!ASSIGNABLE_ROLES.includes(role)) {
      throw new AppError('Vai trò không hợp lệ. Chỉ có Lead hoặc Thành viên', 400);
    }

    const access = await getWorkspaceAccess(req, req.params.workspaceId);
    if (!access.canManageMembers) throw new AppError('Chỉ Admin mới có quyền cử hoặc gỡ Lead', 403);
    assertWorkspaceOpen(access.workspace);

    const member = await WorkspaceMember.findOne({
      where: { id: req.params.memberId, workspace_id: req.params.workspaceId, status: 'ACTIVE' },
      include: [{ model: CandidateProfile, include: [{ model: User, attributes: ['id', 'full_name'] }] }]
    });
    if (!member) throw new AppError('Không tìm thấy thành viên', 404);

    const oldRole = member.role;
    if (oldRole === role) return res.json({ success: true, data: member });
    await member.update({ role });

    const u = member.CandidateProfile?.User;
    if (u) {
      const projectName = access.workspace?.name || 'dự án';
      await logActivity(req, {
        action: 'WORKSPACE_MEMBER_ROLE_CHANGED',
        entity_type: 'workspace_member',
        entity_id: member.id,
        entity_name: u.full_name,
        old_value: oldRole,
        new_value: role,
        description: `Đã đổi vai trò của ${u.full_name} thành ${ROLE_VI[role]}`,
        // Người được đổi vai trò nhận thông báo + email nói rõ vai trò mới và quyền hạn
        notify_message: `${req.user?.full_name || 'Quản trị viên'} đã đổi vai trò của bạn trong Workspace "${projectName}" thành ${ROLE_VI[role]}.\n${ROLE_HINT[role]}`,
        metadata: { workspace_id: req.params.workspaceId, user_id: u.id },
        notify_user_ids: [u.id],
        notify_link: `/candidate/workspaces/${req.params.workspaceId}`,
      });
    }

    res.json({ success: true, data: member });
  } catch (error) { next(error); }
};

// GET /api/workspaces/:id/stats
exports.getWorkspaceStats = async (req, res, next) => {
  try {
    const { Task, WorkspaceMember: WM, CandidateProfile: CP, User: U } = require('../models');

    const workspaceId = req.params.id;
    const access = await getWorkspaceAccess(req, workspaceId);
    if (!access.canView) throw new AppError('Bạn không phải thành viên của Workspace này', 403);

    const tasks = await Task.findAll({
      where: { workspace_id: workspaceId },
      include: [{
        model: WM, as: 'Assignees', through: { attributes: [] }, attributes: ['id'],
        include: [{ model: CP, attributes: ['id'], include: [{ model: U, attributes: ['full_name'] }] }],
      }],
    });

    const now = new Date();
    // Deadline tính hết ngày; chỉ task chưa gửi duyệt (Cần làm / Đang làm) mới bị coi là quá hạn
    const deadlineEnd = (d) => { const end = new Date(d); end.setHours(23, 59, 59, 999); return end; };
    const isOpen = (t) => ['TODO', 'IN_PROGRESS'].includes(t.status);
    const isOverdue = (t) => t.deadline && isOpen(t) && deadlineEnd(t.deadline) < now;
    const daysLeft = (t) => (deadlineEnd(t.deadline) - now) / (1000 * 60 * 60 * 24);
    const isDueSoon = (t) => t.deadline && isOpen(t) && daysLeft(t) >= 0 && daysLeft(t) <= 3;
    const activeTasks = tasks.filter(t => t.status !== 'CANCELLED');
    const stats = {
      total: activeTasks.length,
      by_status: {
        TODO: tasks.filter(t => t.status === 'TODO').length,
        IN_PROGRESS: tasks.filter(t => t.status === 'IN_PROGRESS').length,
        REVIEW: tasks.filter(t => t.status === 'REVIEW').length,
        DONE: tasks.filter(t => t.status === 'DONE').length,
      },
      overdue: tasks.filter(isOverdue).length,
      due_soon: tasks.filter(isDueSoon).length,
      // Việc cần chú ý: quá hạn và sắp đến hạn (3 ngày tới), gần hạn nhất lên trước
      attention: tasks
        .filter(t => isOverdue(t) || isDueSoon(t))
        .sort((x, y) => new Date(x.deadline) - new Date(y.deadline))
        .slice(0, 10)
        .map(t => ({
          id: t.id,
          title: t.title,
          status: t.status,
          priority: t.priority,
          deadline: t.deadline,
          overdue: !!isOverdue(t),
          assignees: (t.Assignees || []).map(a => a.CandidateProfile?.User?.full_name).filter(Boolean),
        })),
    };

    // Khối lượng việc của từng thành viên (giống "Workload" trong Jira)
    const members = await WM.findAll({
      where: { workspace_id: workspaceId, status: 'ACTIVE' },
      include: [{ model: CP, attributes: ['id', 'avatar_url'], include: [{ model: U, attributes: ['full_name'] }] }]
    });

    const memberStats = members.map((m) => {
      const assigned = tasks.filter(t => t.status !== 'CANCELLED' && t.Assignees?.some(a => a.id === m.id));
      return {
        id: m.id,
        role: m.role,
        name: m.CandidateProfile?.User?.full_name,
        total_assigned: assigned.length,
        todo: assigned.filter(t => t.status === 'TODO').length,
        in_progress: assigned.filter(t => t.status === 'IN_PROGRESS').length,
        review: assigned.filter(t => t.status === 'REVIEW').length,
        done: assigned.filter(t => t.status === 'DONE').length,
        overdue: assigned.filter(isOverdue).length,
      };
    });
    // Người đang có nhiều việc chưa xong nhất lên trước
    memberStats.sort((x, y) => (y.todo + y.in_progress + y.review) - (x.todo + x.in_progress + x.review));

    res.json({ success: true, data: { ...stats, members: memberStats } });
  } catch (error) { next(error); }
};
