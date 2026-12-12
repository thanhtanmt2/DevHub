const { sequelize } = require('../models');

// Dữ liệu dùng chung cho danh sách tin: nhóm lĩnh vực và kỹ năng của tin.
// Phần chấm độ phù hợp hồ sơ – tin nằm ở aiJobMatch.js (mô hình Machine Learning).

// Nhóm hướng nghề: gom các kỹ năng liên quan (khớp theo tên kỹ năng trong danh mục). Dùng cho bộ lọc lĩnh vực ở trang chủ.
const CATEGORIES = [
  { key: 'frontend', label: 'Frontend', skills: ['React', 'Vue.js', 'Angular', 'Next.js', 'Tailwind CSS', 'Redux', 'HTML/CSS'] },
  { key: 'backend', label: 'Backend', skills: ['Node.js', 'Express.js', 'NestJS', 'Java', 'Spring Boot', 'PHP', 'Laravel', 'Python', 'Django', 'Ruby on Rails', 'C#', '.NET Core', 'Microservices'] },
  { key: 'mobile', label: 'Mobile', skills: ['Flutter', 'React Native', 'Kotlin', 'Swift'] },
  { key: 'qa', label: 'QA / Tester', skills: ['Manual Testing', 'Selenium', 'Cypress', 'Postman', 'Jira'] },
  { key: 'data', label: 'Data & AI', skills: ['Machine Learning', 'TensorFlow', 'Pandas', 'Power BI'] },
  { key: 'devops', label: 'DevOps & Cloud', skills: ['Docker', 'Kubernetes', 'CI/CD', 'AWS', 'Azure', 'GCP', 'Linux'] },
  { key: 'design', label: 'UI/UX', skills: ['Figma', 'UI/UX Design'] },
];

// Kỹ năng đầy đủ của một nhóm tin: Map(jobId → [{ id, name }]). kind: 'job' (tin tuyển dụng) | 'project' (vị trí dự án thời vụ)
async function loadJobSkills(jobIds, kind = 'job') {
  const map = new Map();
  if (!jobIds.length) return map;
  const [table, col] = kind === 'project' ? ['project_job_skills', 'project_job_id'] : ['job_post_skills', 'job_post_id'];
  const rows = await sequelize.query(
    `SELECT js.${col} AS job_id, s.id, s.name FROM ${table} js JOIN skills s ON s.id = js.skill_id WHERE js.${col} IN (:ids)`,
    { replacements: { ids: jobIds }, type: 'SELECT' }
  );
  for (const r of rows) {
    if (!map.has(r.job_id)) map.set(r.job_id, []);
    map.get(r.job_id).push({ id: r.id, name: r.name });
  }
  return map;
}

module.exports = { CATEGORIES, loadJobSkills };
