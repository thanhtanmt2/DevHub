const path = require('path');
const AppError = require('./AppError');
const { normalizeDate, normName } = require('./cvParser');
const { extractTextFromDocx } = require('./jdParser');

const ALLOWED_LABELS = ['Frontend', 'Backend', 'Bug', 'Feature', 'Design', 'Testing', 'DevOps', 'Research'];
const PRIORITIES = ['URGENT', 'HIGH', 'MEDIUM', 'LOW'];
const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};
const TEXT_DOC_EXTENSIONS = ['.txt', '.md', '.csv', '.json'];
const ALLOWED_DOC_EXTENSIONS = [...Object.keys(MIME_BY_EXT), '.docx', ...TEXT_DOC_EXTENSIONS];

const TASK_AI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    tasks: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          description: { type: 'STRING' },
          priority: { type: 'STRING', enum: PRIORITIES },
          labels: { type: 'ARRAY', items: { type: 'STRING', enum: ALLOWED_LABELS } },
          deadline: { type: 'STRING', nullable: true },
          sub_tasks: { type: 'ARRAY', items: { type: 'STRING' } },
          assignee_keys: { type: 'ARRAY', items: { type: 'STRING' } },
          reason: { type: 'STRING', nullable: true },
        },
        required: ['title', 'description', 'priority', 'labels', 'sub_tasks', 'assignee_keys'],
      },
    },
  },
  required: ['summary', 'tasks'],
};

function formatLocalDate(d) {
  if (!d) return null;
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return null;
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function clampInt(val, fallback, min, max) {
  const n = Number.parseInt(val, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

/**
 * Xây dựng ngữ cảnh dự án, thành viên đang hoạt động và các task hiện có để Gemini
 * hiểu tiến độ, kỹ năng từng người và tránh gợi ý trùng lặp.
 */
function buildWorkspaceContext({ workspace, project, members = [], existingTasks = [], workload = {} }, todayStr) {
  const lines = [`NGÀY HIỆN TẠI: ${todayStr}`, `WORKSPACE: ${workspace?.name || 'Workspace'}`];

  if (project) {
    lines.push(`DỰ ÁN: ${project.name || ''}`);
    if (project.description) lines.push(`MÔ TẢ DỰ ÁN: ${String(project.description).trim().slice(0, 3000)}`);
    const startStr = formatLocalDate(project.start_date);
    const endStr = formatLocalDate(project.expected_end_date);
    if (startStr || endStr) {
      lines.push(`THỜI GIAN DỰ ÁN: ${startStr || '?'} → ${endStr || 'chưa ấn định'}`);
    }
    const jobs = project.ProjectJobs || [];
    if (jobs.length) {
      lines.push('CÁC VỊ TRÍ TUYỂN DỤNG TRONG DỰ ÁN:');
      for (const j of jobs) {
        const jobSkills = (j.Skills || []).map((s) => s.name).filter(Boolean);
        lines.push(`- ${j.title}${jobSkills.length ? ` (Kỹ năng: ${jobSkills.join(', ')})` : ''}`);
      }
    }
  }

  const keyToMemberId = new Map();
  if (members.length) {
    lines.push('\nTHÀNH VIÊN ĐANG HOẠT ĐỘNG TRONG WORKSPACE (chỉ dùng mã M1, M2... cho assignee_keys):');
    members.forEach((m, idx) => {
      const key = `M${idx + 1}`;
      keyToMemberId.set(key, m.id);
      const name = m.CandidateProfile?.User?.full_name || 'Thành viên';
      const title = m.ProjectJob?.title || m.CandidateProfile?.professional_title || 'Chưa rõ vị trí';
      const profileSkills = (m.CandidateProfile?.Skills || []).map((s) => s.name);
      const jobSkills = (m.ProjectJob?.Skills || []).map((s) => s.name);
      const allSkills = [...new Set([...jobSkills, ...profileSkills].filter(Boolean))];
      const load = workload[m.id] || 0;
      lines.push(
        `- ${key}: ${name} | Vai trò: ${m.role} | Vị trí: ${title} | Kỹ năng: ${allSkills.length ? allSkills.join(', ') : 'chưa cập nhật'} | Đang làm: ${load} task`
      );
    });
  } else {
    lines.push('\nTHÀNH VIÊN: Chưa có thành viên trong Workspace — để assignee_keys là [].');
  }

  const nonCancelled = existingTasks.filter((t) => t.status !== 'CANCELLED');
  const existingNormTitles = new Map();
  for (const t of nonCancelled) {
    const nt = normName(t.title);
    if (nt && !existingNormTitles.has(nt)) existingNormTitles.set(nt, t.title);
  }

  if (nonCancelled.length) {
    lines.push(`\nDANH SÁCH TASK HIỆN CÓ TRÊN BẢNG (${nonCancelled.length} task — tránh tạo trùng):`);
    for (const t of nonCancelled.slice(0, 60)) {
      lines.push(`- [${t.status}] ${t.title}`);
    }
  } else {
    lines.push('\nDANH SÁCH TASK HIỆN CÓ: Bảng chưa có task nào.');
  }

  return {
    contextText: lines.join('\n'),
    keyToMemberId,
    existingNormTitles,
  };
}

/**
 * Chuyển tài liệu tải lên (PDF/ảnh inline hoặc DOCX/TXT/MD/CSV/JSON dạng text)
 * và văn bản dán trực tiếp thành mảng parts gửi Gemini.
 */
function buildDocumentParts({ file, rawText }) {
  const parts = [];
  if (file?.buffer) {
    const originalName = Buffer.from(file.originalname || 'document.txt', 'latin1').toString('utf8');
    const ext = path.extname(originalName).toLowerCase();
    if (!ALLOWED_DOC_EXTENSIONS.includes(ext)) {
      throw new AppError(`Định dạng file không hỗ trợ. Chấp nhận: ${ALLOWED_DOC_EXTENSIONS.join(', ')}`, 400);
    }
    if (MIME_BY_EXT[ext]) {
      parts.push({
        inline_data: {
          mime_type: MIME_BY_EXT[ext],
          data: file.buffer.toString('base64'),
        },
      });
      parts.push({ text: `Tên file đính kèm: ${originalName}` });
    } else {
      const content = ext === '.docx' ? extractTextFromDocx(file.buffer) : file.buffer.toString('utf8').trim();
      if (!content) {
        throw new AppError('File tải lên đang trống hoặc không có nội dung văn bản.', 400);
      }
      parts.push({ text: `NỘI DUNG TÀI LIỆU (${originalName}):\n${content.slice(0, 40000)}` });
    }
  }

  const pasted = typeof rawText === 'string' ? rawText.trim() : '';
  if (pasted) {
    parts.push({ text: `NỘI DUNG VĂN BẢN ĐƯỢC CUNG CẤP:\n${pasted.slice(0, 40000)}` });
  }
  return parts;
}

async function callGeminiTaskApi({ parts, temperature }) {
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
  const generationConfig = {
    responseMimeType: 'application/json',
    responseSchema: TASK_AI_SCHEMA,
    temperature,
    // Giới hạn thinkingBudget cho Gemini 2.5/3.x để phản hồi nhanh (~3-6s thay vì suy nghĩ quá lâu gây timeout)
    ...(/gemini-(2\.5|3)/i.test(model) ? { thinkingConfig: { thinkingBudget: 256 } } : {}),
  };
  const payload = JSON.stringify({
    contents: [{ parts }],
    generationConfig,
  });

  let res;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': process.env.GEMINI_API_KEY,
        },
        signal: AbortSignal.timeout(90000),
        body: payload,
      });
    } catch {
      throw new AppError('Không kết nối được dịch vụ AI hoặc quá thời gian chờ. Vui lòng thử lại.', 503);
    }
    if (res.status !== 503 || attempt === 1) break;
    await new Promise((r) => setTimeout(r, 1500));
  }

  if (!res.ok) {
    console.error('Gemini task AI error', res.status, (await res.text()).slice(0, 300));
    throw new AppError(
      res.status === 429 || res.status === 503
        ? 'Dịch vụ AI đang quá tải, vui lòng thử lại sau ít phút.'
        : 'Dịch vụ AI gặp lỗi khi xử lý yêu cầu, vui lòng thử lại.',
      503
    );
  }

  const json = await res.json();
  const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError('AI không trả về danh sách công việc hợp lệ. Hãy thử lại hoặc mô tả rõ hơn.', 422);
  }
}

function normalizeAiOutput(parsed, { keyToMemberId, todayStr, existingNormTitles, maxTasks }) {
  const rawTasks = Array.isArray(parsed?.tasks) ? parsed.tasks.slice(0, maxTasks) : [];
  const tasks = [];

  for (const item of rawTasks) {
    const title = String(item?.title || '').trim().slice(0, 255);
    if (!title) continue;

    const description = String(item?.description || '').trim().slice(0, 5000);
    const priority = PRIORITIES.includes(item?.priority) ? item.priority : 'MEDIUM';
    const labels = [...new Set(
      (Array.isArray(item?.labels) ? item.labels : []).filter((l) => ALLOWED_LABELS.includes(l))
    )];

    const normDl = normalizeDate(item?.deadline);
    let deadline = '';
    let deadlineExpired = false;
    if (normDl) {
      if (normDl >= todayStr) deadline = normDl;
      else deadlineExpired = true;
    }

    const assigneeIds = [...new Set(
      (Array.isArray(item?.assignee_keys) ? item.assignee_keys : [])
        .map((k) => keyToMemberId.get(String(k || '').trim().toUpperCase()))
        .filter(Boolean)
    )];

    const subTasks = (Array.isArray(item?.sub_tasks) ? item.sub_tasks : [])
      .map((s) => String(s ?? '').trim().slice(0, 255))
      .filter(Boolean)
      .slice(0, 15);

    const reason = item?.reason ? String(item.reason).trim().slice(0, 300) : null;
    const duplicateOf = existingNormTitles.get(normName(title)) || null;

    tasks.push({
      title,
      description,
      priority,
      labels,
      deadline,
      deadline_expired: deadlineExpired,
      assignee_ids: assigneeIds,
      sub_tasks: subTasks,
      reason,
      duplicate_of: duplicateOf,
    });
  }

  return {
    summary: String(parsed?.summary || '').trim().slice(0, 1000),
    tasks,
  };
}

/**
 * Đọc task từ tài liệu (PDF/DOCX/TXT/MD/CSV/JSON/Ảnh hoặc văn bản dán)
 * hoặc gợi ý danh sách task tiếp theo dựa trên ngữ cảnh dự án và thành viên Workspace.
 */
async function generateTasksWithGemini({ mode, file, rawText, prompt, maxTasks, context }) {
  if (!process.env.GEMINI_API_KEY) {
    throw new AppError('Chức năng AI chưa được cấu hình (thiếu GEMINI_API_KEY trên máy chủ).', 503);
  }
  if (!['document', 'suggest'].includes(mode)) {
    throw new AppError('Chế độ AI không hợp lệ', 400);
  }

  const cleanPrompt = typeof prompt === 'string' ? prompt.trim().slice(0, 4000) : '';
  const cleanRawText = typeof rawText === 'string' ? rawText.trim() : '';

  if (mode === 'document' && !file?.buffer && !cleanRawText && !cleanPrompt) {
    throw new AppError('Vui lòng tải lên tài liệu hoặc dán nội dung văn bản để AI đọc task.', 400);
  }

  const targetCount = mode === 'document'
    ? clampInt(maxTasks, 15, 1, 20)
    : clampInt(maxTasks, 6, 1, 15);

  const todayStr = formatLocalDate(new Date());
  const { contextText, keyToMemberId, existingNormTitles } = buildWorkspaceContext(context || {}, todayStr);

  const commonRules =
    'QUY TẮC CHUNG:\n' +
    `- Toàn bộ nội dung (summary, title, description, sub_tasks, reason) viết bằng tiếng Việt rõ ràng, chuyên nghiệp.\n` +
    `- title ngắn gọn, mang tính hành động (<= 200 ký tự).\n` +
    `- description mô tả cụ thể mục tiêu, phạm vi công việc và tiêu chí hoàn thành.\n` +
    `- sub_tasks gồm 2 đến 6 đầu việc cụ thể có thể tick hoàn thành.\n` +
    `- priority chọn 1 trong: ${PRIORITIES.join(', ')}.\n` +
    `- labels chỉ chọn từ: ${ALLOWED_LABELS.join(', ')}.\n` +
    `- deadline dạng YYYY-MM-DD (nếu có hạn cụ thể/suy luận hợp lý, phải >= ${todayStr}; không rõ thì để null).\n` +
    `- assignee_keys chỉ dùng mã thành viên (M1, M2...) có trong danh sách thành viên; chọn người có vị trí/kỹ năng phù hợp nhất và cân đối khối lượng task hiện tại. Nếu chưa có thành viên hoặc không phù hợp rõ ràng thì để [].\n` +
    `- reason giải thích ngắn gọn (1 câu) lý do chọn task / phân công hoặc trích dẫn mục nào từ tài liệu.\n`;

  let instruction;
  if (mode === 'document') {
    instruction =
      'Bạn là Quản lý dự án / Tech Lead trên nền tảng DevHub.\n' +
      'Hãy đọc kỹ TÀI LIỆU ĐẶC TẢ / BIÊN BẢN / YÊU CẦU được đính kèm bên dưới và trích xuất, phân rã các đầu việc, tính năng, hạng mục kiểm thử hoặc cột mốc thành các Kanban task cụ thể.\n' +
      `- Trả về tối đa ${targetCount} task quan trọng và đầy đủ nhất từ tài liệu.\n` +
      '- Chỉ bám sát yêu cầu có trong tài liệu và hướng dẫn bổ sung (nếu có), không tự bịa tính năng ngoài phạm vi tài liệu.\n' +
      (cleanPrompt ? `\nHƯỚNG DẪN BỔ SUNG TỪ NGƯỜI QUẢN LÝ:\n${cleanPrompt}\n` : '\n') +
      commonRules +
      `\nNGỮ CẢNH WORKSPACE HIỆN TẠI:\n${contextText}`;
  } else {
    instruction =
      'Bạn là Quản lý dự án / Tech Lead dày dặn kinh nghiệm trên nền tảng DevHub.\n' +
      'Hãy phân tích mô tả dự án, các vị trí tuyển dụng, danh sách task đã có trên bảng Kanban và kỹ năng/tải công việc của từng thành viên để ĐỀ XUẤT các task tiếp theo thiết thực nhất.\n' +
      `- Đề xuất đúng khoảng ${targetCount} task có giá trị cao, hợp logic triển khai dự án.\n` +
      '- TUYỆT ĐỐI KHÔNG lặp lại hoặc trùng ý với các task đã có trong DANH SÁCH TASK HIỆN CÓ.\n' +
      '- Phân công assignee_keys cân đối giữa các thành viên theo kỹ năng và số task đang làm.\n' +
      (cleanPrompt ? `\nYÊU CẦU / TRỌNG TÂM TỪ NGƯỜI QUẢN LÝ:\n${cleanPrompt}\n` : '\n') +
      commonRules +
      `\nNGỮ CẢNH DỰ ÁN & WORKSPACE:\n${contextText}`;
  }

  const parts = [{ text: instruction }];
  if (mode === 'document') {
    parts.push(...buildDocumentParts({ file, rawText: cleanRawText }));
  }

  const parsed = await callGeminiTaskApi({
    parts,
    temperature: mode === 'document' ? 0.1 : 0.35,
  });

  return normalizeAiOutput(parsed, {
    keyToMemberId,
    todayStr,
    existingNormTitles,
    maxTasks: targetCount,
  });
}

module.exports = {
  generateTasksWithGemini,
  ALLOWED_DOC_EXTENSIONS,
  ALLOWED_LABELS,
};
