const fs = require('fs');
const path = require('path');
const { Skill, CandidateSkill } = require('../models');

const UPLOAD_ROOT = path.join(__dirname, '../../uploads');

// Dùng Gemini đọc trực tiếp file CV (PDF) và chọn ra các kỹ năng có trong danh sách kỹ năng của hệ thống.
async function askGemini(buffer, skillNames) {
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
  const prompt =
    'Đây là CV của một ứng viên. Từ DANH SÁCH KỸ NĂNG bên dưới, hãy chọn ra những kỹ năng mà ứng viên thực sự có trong CV ' +
    '(được nhắc đến trong phần kỹ năng, kinh nghiệm hoặc dự án). Chỉ trả về tên đúng như trong danh sách, không thêm tên mới. ' +
    'Trả về JSON là mảng chuỗi.\n\nDANH SÁCH KỸ NĂNG:\n' + skillNames.join(', ');

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'application/pdf', data: buffer.toString('base64') } }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0 },
    }),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = await res.json();
  const text = json.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
  const arr = JSON.parse(text);
  return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
}

// Lọc kỹ năng từ CV và tự thêm vào hồ sơ (source = CV). Không bao giờ ném lỗi ra ngoài:
// thiếu API key / file không phải PDF / Gemini lỗi thì chỉ bỏ qua, không ảnh hưởng việc lưu CV.
// Trả về danh sách tên kỹ năng mới được thêm.
async function extractSkillsFromCv(profileId, fileUrl) {
  try {
    if (!process.env.GEMINI_API_KEY || !fileUrl) return [];
    if (path.extname(fileUrl.split('?')[0]).toLowerCase() !== '.pdf') return [];

    const filePath = path.join(UPLOAD_ROOT, fileUrl.split('?')[0].replace(/^\/?uploads\//, ''));
    if (!filePath.startsWith(UPLOAD_ROOT) || !fs.existsSync(filePath)) return [];

    const allSkills = await Skill.findAll({ attributes: ['id', 'name'] });
    if (!allSkills.length) return [];
    const names = await askGemini(fs.readFileSync(filePath), allSkills.map((s) => s.name));

    const byName = new Map(allSkills.map((s) => [s.name.trim().toLowerCase(), s]));
    const matched = [...new Set(names.map((n) => byName.get(n.trim().toLowerCase())).filter(Boolean))];
    const existing = new Set((await CandidateSkill.findAll({ where: { candidate_profile_id: profileId }, attributes: ['skill_id'] })).map((c) => c.skill_id));

    const added = [];
    for (const s of matched) {
      if (existing.has(s.id)) continue;
      await CandidateSkill.create({ candidate_profile_id: profileId, skill_id: s.id, source: 'CV' });
      added.push(s.name);
    }
    return added;
  } catch (err) {
    console.error('CV skill extraction failed:', err.message);
    return [];
  }
}

module.exports = { extractSkillsFromCv };
