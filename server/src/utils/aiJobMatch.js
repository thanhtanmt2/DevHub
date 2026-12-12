const fs = require('fs');
const path = require('path');
const { sequelize, CandidateProfile, Experience } = require('../models');
const { getEvidenceForProfiles } = require('./skillEvidence');

// ─────────────────────────────────────────────────────────────────────────────
// Module suy luận AI (Machine Learning) chấm độ phù hợp CV – Job cho DevHub.
// Đọc trọng số từ mô hình tự huấn luyện (ml/devhub_match_bundle.json):
//   - TF-IDF Word (1–2 gram) & Char (3–5 gram) Cosine Similarity
//   - 14 đặc trưng nghiệp vụ IT (kỹ năng, kinh nghiệm, nhóm ngành nghề, độ dài...)
//   - StandardScaler + Logistic Regression Softmax (3 lớp: No Fit / Potential Fit / Good Fit)
// Đây là cách đề xuất việc làm / dự án duy nhất trên web (trang chủ, dashboard ứng viên, danh sách và chi tiết tin).
// ─────────────────────────────────────────────────────────────────────────────

const BUNDLE_PATHS = [
  path.resolve(__dirname, '../../../ml/devhub_match_bundle.json'),
  path.resolve(__dirname, '../ml/devhub_match_bundle.json'),
];

const EXPERIENCE_YEARS_MAP = {
  NONE: 0,
  UNDER_1: 0.5,
  Y1_2: 1.5,
  Y2_5: 3.0,
  OVER_5: 5.0,
};

// Trừ điểm khi hồ sơ chưa đủ số năm tối thiểu (cận dưới của từng mức) mà tin yêu cầu.
// Mức trừ do nhóm tự chọn sau khi đo trên các hồ sơ mẫu, không phải do mô hình học được.
const EXPERIENCE_MIN_YEARS = { NONE: 0, UNDER_1: 0, Y1_2: 1, Y2_5: 2, OVER_5: 5 };
const EXPERIENCE_PENALTY_PER_YEAR = 2;

const SKILL_ALIASES = {
  reactjs: 'react',
  'react.js': 'react',
  vuejs: 'vue',
  'vue.js': 'vue',
  'node.js': 'nodejs',
  'express.js': 'express',
  expressjs: 'express',
  'next.js': 'nextjs',
  'tailwind css': 'tailwind',
  '.net core': '.net',
  dotnet: '.net',
  'ui/ux design': 'ui/ux',
  postgres: 'postgresql',
  'html/css': 'html/css',
};

const DISPLAY_SKILL_NAMES = {
  react: 'React',
  vue: 'Vue.js',
  angular: 'Angular',
  nextjs: 'Next.js',
  tailwind: 'Tailwind CSS',
  redux: 'Redux',
  html: 'HTML',
  css: 'CSS',
  'html/css': 'HTML/CSS',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  nodejs: 'Node.js',
  express: 'Express.js',
  nestjs: 'NestJS',
  java: 'Java',
  'spring boot': 'Spring Boot',
  spring: 'Spring',
  php: 'PHP',
  laravel: 'Laravel',
  python: 'Python',
  django: 'Django',
  fastapi: 'FastAPI',
  flask: 'Flask',
  ruby: 'Ruby',
  rails: 'Ruby on Rails',
  'c#': 'C#',
  '.net': '.NET',
  go: 'Go',
  golang: 'Golang',
  rust: 'Rust',
  'c++': 'C++',
  microservices: 'Microservices',
  graphql: 'GraphQL',
  'rest api': 'REST API',
  restful: 'RESTful',
  flutter: 'Flutter',
  'react native': 'React Native',
  kotlin: 'Kotlin',
  swift: 'Swift',
  android: 'Android',
  ios: 'iOS',
  dart: 'Dart',
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  mongodb: 'MongoDB',
  redis: 'Redis',
  sql: 'SQL',
  nosql: 'NoSQL',
  elasticsearch: 'Elasticsearch',
  firebase: 'Firebase',
  docker: 'Docker',
  kubernetes: 'Kubernetes',
  k8s: 'Kubernetes',
  'ci/cd': 'CI/CD',
  jenkins: 'Jenkins',
  'github actions': 'GitHub Actions',
  aws: 'AWS',
  azure: 'Azure',
  gcp: 'GCP',
  linux: 'Linux',
  terraform: 'Terraform',
  nginx: 'Nginx',
  'machine learning': 'Machine Learning',
  'deep learning': 'Deep Learning',
  tensorflow: 'TensorFlow',
  pytorch: 'PyTorch',
  'scikit-learn': 'scikit-learn',
  pandas: 'Pandas',
  numpy: 'NumPy',
  nlp: 'NLP',
  opencv: 'OpenCV',
  'power bi': 'Power BI',
  tableau: 'Tableau',
  selenium: 'Selenium',
  cypress: 'Cypress',
  postman: 'Postman',
  jira: 'Jira',
  'manual testing': 'Manual Testing',
  'automation testing': 'Automation Testing',
  qa: 'QA',
  figma: 'Figma',
  'ui/ux': 'UI/UX',
  photoshop: 'Photoshop',
  git: 'Git',
  agile: 'Agile',
  scrum: 'Scrum',
};

const YEAR_MS = 365.25 * 86400000;
let cachedBundle = null;
let warnedMissing = false;

function getBundle() {
  if (cachedBundle) return cachedBundle;
  for (const p of BUNDLE_PATHS) {
    try {
      if (!fs.existsSync(p)) continue;
      const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (!raw?.tfidf_word?.vocabulary || !raw?.tfidf_char?.vocabulary || !raw?.scaler || !raw?.logreg) {
        continue;
      }
      cachedBundle = {
        ...raw,
        itSkillsNorm: (raw.it_skills || []).map((s) => String(s).toLowerCase().trim()).filter(Boolean),
        roleFamilyMatchers: Object.fromEntries(
          Object.entries(raw.role_families || {}).map(([fam, kws]) => [
            fam,
            (kws || []).map((k) => normalizeText(k)).filter(Boolean).map(familyKeywordRe),
          ])
        ),
        tfidfWord: {
          vocabMap: new Map(Object.entries(raw.tfidf_word.vocabulary)),
          idf: raw.tfidf_word.idf,
          ngramRange: raw.tfidf_word.ngram_range || [1, 2],
          sublinearTf: raw.tfidf_word.sublinear_tf !== false,
        },
        tfidfChar: {
          vocabMap: new Map(Object.entries(raw.tfidf_char.vocabulary)),
          idf: raw.tfidf_char.idf,
          ngramRange: raw.tfidf_char.ngram_range || [3, 5],
          sublinearTf: raw.tfidf_char.sublinear_tf !== false,
        },
      };
      return cachedBundle;
    } catch (err) {
      if (!warnedMissing) {
        console.warn(`[aiJobMatch] Không thể đọc bundle ML tại ${p}:`, err.message);
        warnedMissing = true;
      }
    }
  }
  if (!warnedMissing) {
    console.warn('[aiJobMatch] Chưa tìm thấy file ml/devhub_match_bundle.json — bỏ qua chế độ AI.');
    warnedMissing = true;
  }
  return null;
}

function normalizeText(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/front[\s-]?end/g, 'frontend')
    .replace(/back[\s-]?end/g, 'backend')
    .replace(/full[\s-]?stack/g, 'fullstack')
    .replace(/[^a-z0-9+#.\s/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonSkill(s) {
  const base = String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
  return SKILL_ALIASES[base] || base;
}

function addSkillToken(targetSet, rawSkill) {
  const c = canonSkill(rawSkill);
  if (!c) return;
  if (c === 'html/css') {
    targetSet.add('html');
    targetSet.add('css');
    targetSet.add('html/css');
  } else {
    targetSet.add(c);
  }
}

function extractSkills(normText, itSkills) {
  const padded = ` ${normText} `;
  const found = new Set();
  for (const sk of itSkills) {
    if (padded.includes(` ${sk} `)) {
      addSkillToken(found, sk);
    }
  }
  return found;
}

function extractYears(normText) {
  const re = /(\d+(?:\.\d+)?)\s*(?:\+?\s*)?(?:years?|yrs?|nam)/g;
  let maxVal = 0;
  let match;
  while ((match = re.exec(normText)) !== null) {
    const val = parseFloat(match[1]);
    if (Number.isFinite(val) && val > 0 && val <= 25 && val > maxVal) {
      maxVal = val;
    }
  }
  return maxVal;
}

// Từ khóa nhóm nghề phải là từ nguyên vẹn: "java" không khớp "javascript", "cloud" không khớp "cloudinary".
// Vẫn nhận các cách viết khác của cùng từ đó: "reactjs", "react.js", "html5", "testers".
function familyKeywordRe(kw) {
  return new RegExp(`(^|[^a-z0-9])${escapeRe(kw)}(js|s|\\d+)?($|[^a-z0-9])`);
}

function extractFamilies(normText, familyMatchers) {
  const fams = new Set();
  for (const [fam, matchers] of Object.entries(familyMatchers)) {
    if (matchers.some((re) => re.test(normText))) {
      fams.add(fam);
    }
  }
  if (fams.has('fullstack')) {
    fams.add('frontend');
    fams.add('backend');
  }
  return fams;
}

function yearsBetween(start, end) {
  if (!start) return 0.5;
  const a = new Date(start).getTime();
  const b = end ? new Date(end).getTime() : Date.now();
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? (b - a) / YEAR_MS : 0.5;
}

function l2NormalizeCounts(counts, vocabMap, idf, sublinearTf) {
  const vec = new Map();
  let normSq = 0;
  for (const [gram, cnt] of counts.entries()) {
    const idx = vocabMap.get(gram);
    if (idx === undefined) continue;
    const tf = sublinearTf ? 1 + Math.log(cnt) : cnt;
    const w = tf * idf[idx];
    if (w !== 0) {
      vec.set(idx, w);
      normSq += w * w;
    }
  }
  if (normSq <= 0) return vec;
  const invNorm = 1 / Math.sqrt(normSq);
  for (const [idx, w] of vec.entries()) {
    vec.set(idx, w * invNorm);
  }
  return vec;
}

function vectorizeWord(normText, tfidfWord) {
  const toks = normText.match(/[a-z0-9_]{2,}/g) || [];
  const counts = new Map();
  const [minN, maxN] = tfidfWord.ngramRange;
  for (let i = 0; i < toks.length; i += 1) {
    if (minN <= 1 && maxN >= 1) {
      const uni = toks[i];
      if (tfidfWord.vocabMap.has(uni)) {
        counts.set(uni, (counts.get(uni) || 0) + 1);
      }
    }
    if (minN <= 2 && maxN >= 2 && i + 1 < toks.length) {
      const bi = `${toks[i]} ${toks[i + 1]}`;
      if (tfidfWord.vocabMap.has(bi)) {
        counts.set(bi, (counts.get(bi) || 0) + 1);
      }
    }
  }
  return l2NormalizeCounts(counts, tfidfWord.vocabMap, tfidfWord.idf, tfidfWord.sublinearTf);
}

function vectorizeCharWb(normText, tfidfChar) {
  const words = normText.split(/\s+/).filter(Boolean);
  const counts = new Map();
  const [minN, maxN] = tfidfChar.ngramRange;
  for (const w of words) {
    const padded = ` ${w} `;
    for (let n = minN; n <= maxN; n += 1) {
      if (padded.length < n) continue;
      for (let i = 0; i <= padded.length - n; i += 1) {
        const gram = padded.slice(i, i + n);
        if (tfidfChar.vocabMap.has(gram)) {
          counts.set(gram, (counts.get(gram) || 0) + 1);
        }
      }
    }
  }
  return l2NormalizeCounts(counts, tfidfChar.vocabMap, tfidfChar.idf, tfidfChar.sublinearTf);
}

function sparseDot(vecA, vecB) {
  if (!vecA.size || !vecB.size) return 0;
  const [small, large] = vecA.size <= vecB.size ? [vecA, vecB] : [vecB, vecA];
  let sum = 0;
  for (const [idx, val] of small.entries()) {
    const other = large.get(idx);
    if (other !== undefined) sum += val * other;
  }
  return Math.max(0, Math.min(1, sum));
}

function softmax(logits) {
  const maxLogit = Math.max(...logits);
  const exps = logits.map((z) => Math.exp(z - maxLogit));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  return exps.map((e) => e / sum);
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasSkillPhrase(normText, phrase) {
  if (!phrase) return false;
  const re = new RegExp(`(^|[^a-z0-9+#.])${escapeRe(phrase)}($|[^a-z0-9+#.])`);
  return re.test(normText);
}

function formatSkillLabel(sk) {
  if (DISPLAY_SKILL_NAMES[sk]) return DISPLAY_SKILL_NAMES[sk];
  return sk.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Xây dựng ngữ cảnh hồ sơ ứng viên đã vector hóa sẵn để chấm hàng loạt tin tuyển dụng/dự án.
 * Trả về null nếu chưa tải được model hoặc người dùng không phải ứng viên có dữ liệu hồ sơ.
 */
async function getAiCandidateContext(req) {
  if (!req.user || !req.userRoles?.includes('CANDIDATE')) return null;
  const bundle = getBundle();
  if (!bundle) return null;

  const profile = await CandidateProfile.findOne({
    where: { user_id: req.user.id },
    attributes: ['id', 'professional_title', 'introduction', 'address'],
  });
  if (!profile) return null;

  const [skillRows, exps, evidenceAll] = await Promise.all([
    sequelize.query(
      'SELECT s.id, s.name FROM candidate_skills cs JOIN skills s ON s.id = cs.skill_id WHERE cs.candidate_profile_id = :id',
      { replacements: { id: profile.id }, type: 'SELECT' }
    ),
    Experience.findAll({ where: { candidate_profile_id: profile.id }, raw: true }),
    getEvidenceForProfiles([profile.id]),
  ]);

  if (!skillRows.length && !exps.length && !profile.professional_title && !profile.introduction) {
    return null;
  }

  const evidence = evidenceAll.get(profile.id) || new Map();

  let expYearsSum = 0;
  for (const e of exps) {
    if (e.type === 'PROJECT') continue;
    expYearsSum += yearsBetween(e.start_date, e.end_date) * (e.type === 'PERSONAL' ? 0.5 : 1);
  }
  const seenPositions = new Set();
  const evidenceChunks = [];
  for (const evList of evidence.values()) {
    for (const ev of evList) {
      if (ev.position && !seenPositions.has(ev.position)) {
        seenPositions.add(ev.position);
        expYearsSum += 0.5;
        evidenceChunks.push(`${ev.position} ${ev.project_name || ''}`.trim());
      }
    }
  }

  const expChunks = exps.map((e) =>
    [e.job_title, e.company_name, e.description, ...(e.tasks || []), ...(e.technologies || [])]
      .filter(Boolean)
      .join(' ')
  );
  const declaredSkillNames = skillRows.map((s) => s.name).filter(Boolean);
  const draftText = [
    profile.professional_title,
    profile.introduction,
    declaredSkillNames.join(' '),
    ...evidenceChunks,
    ...expChunks,
  ]
    .filter(Boolean)
    .join(' ');

  const textYears = extractYears(normalizeText(draftText));
  const cvYears = Math.min(25, Math.round(Math.max(expYearsSum, textYears) * 10) / 10);

  const fullCvText = [
    profile.professional_title,
    cvYears > 0 ? `${cvYears} years experience` : '',
    profile.introduction,
    declaredSkillNames.length ? `skills ${declaredSkillNames.join(' ')}` : '',
    ...evidenceChunks,
    ...expChunks,
  ]
    .filter(Boolean)
    .join(' ');

  const cvNorm = normalizeText(fullCvText);
  const cvSkillsSet = extractSkills(cvNorm, bundle.itSkillsNorm);
  for (const name of declaredSkillNames) addSkillToken(cvSkillsSet, name);
  for (const e of exps) {
    for (const t of e.technologies || []) addSkillToken(cvSkillsSet, t);
  }

  return {
    bundle,
    address: profile.address || '',
    cvNorm,
    cvWordVec: vectorizeWord(cvNorm, bundle.tfidfWord),
    cvCharVec: vectorizeCharWb(cvNorm, bundle.tfidfChar),
    cvSkillsSet,
    declaredIds: new Set(skillRows.map((s) => s.id)),
    cvFamilies: extractFamilies(cvNorm, bundle.roleFamilyMatchers),
    cvTokens: new Set(cvNorm.split(' ').filter(Boolean)),
    cvYears,
  };
}

/**
 * Chấm độ phù hợp của một tin tuyển dụng hoặc vị trí dự án bằng mô hình ML tự huấn luyện.
 */
function scoreJobByAi(job, ctx) {
  if (!ctx?.bundle) return null;
  const { bundle } = ctx;
  const jobSkillsList = job.skills || job.Skills || [];
  const jdSkillNames = jobSkillsList.map((s) => s.name).filter(Boolean);
  const jdHintYears =
    job.experience && EXPERIENCE_YEARS_MAP[job.experience] !== undefined
      ? EXPERIENCE_YEARS_MAP[job.experience]
      : null;

  const jdText = [
    job.title,
    jdHintYears !== null && jdHintYears > 0 ? `${jdHintYears} years experience` : '',
    job.Project?.name,
    job.Project?.description,
    job.description,
    job.requirements,
    jdSkillNames.length ? `skills ${jdSkillNames.join(' ')}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const jdNorm = normalizeText(jdText);
  const jdWordVec = vectorizeWord(jdNorm, bundle.tfidfWord);
  const jdCharVec = vectorizeCharWb(jdNorm, bundle.tfidfChar);

  const cos_word = sparseDot(ctx.cvWordVec, jdWordVec);
  const cos_char = sparseDot(ctx.cvCharVec, jdCharVec);

  const jdSkillsSet = extractSkills(jdNorm, bundle.itSkillsNorm);
  for (const name of jdSkillNames) addSkillToken(jdSkillsSet, name);

  const interSkills = new Set([...jdSkillsSet].filter((sk) => ctx.cvSkillsSet.has(sk)));
  const unionSkillsSize = new Set([...ctx.cvSkillsSet, ...jdSkillsSet]).size;

  const matched_skills = [];
  const missing_skills = [];
  if (jobSkillsList.length > 0) {
    for (const s of jobSkillsList) {
      const c = canonSkill(s.name);
      const isMatch =
        (s.id && ctx.declaredIds.has(s.id)) ||
        ctx.cvSkillsSet.has(c) ||
        (c === 'html/css' && (ctx.cvSkillsSet.has('html') || ctx.cvSkillsSet.has('css'))) ||
        hasSkillPhrase(ctx.cvNorm, normalizeText(s.name));
      if (isMatch) matched_skills.push(s.name);
      else missing_skills.push(s.name);
    }
  } else {
    for (const sk of jdSkillsSet) {
      if (sk === 'html/css') continue;
      if (ctx.cvSkillsSet.has(sk)) matched_skills.push(formatSkillLabel(sk));
      else missing_skills.push(formatSkillLabel(sk));
    }
  }

  const matched_skills_cnt = interSkills.size;
  const jd_skills_cnt = jdSkillsSet.size;
  const skill_coverage = jd_skills_cnt > 0 ? matched_skills_cnt / jd_skills_cnt : 0;
  const skill_jaccard = unionSkillsSize > 0 ? matched_skills_cnt / unionSkillsSize : 0;

  const jd_years = jdHintYears !== null ? jdHintYears : extractYears(jdNorm);
  const cv_years = ctx.cvYears;
  const years_diff = cv_years - jd_years;
  const years_ratio = jd_years > 0 ? Math.min(cv_years / Math.max(jd_years, 1.0), 2.0) : 1.0;

  const jdFamilies = extractFamilies(jdNorm, bundle.roleFamilyMatchers);
  const same_family = [...jdFamilies].some((f) => ctx.cvFamilies.has(f)) ? 1.0 : 0.0;
  const famInter = [...jdFamilies].filter((f) => ctx.cvFamilies.has(f)).length;
  const famUnion = new Set([...ctx.cvFamilies, ...jdFamilies]).size;
  const family_jaccard = famUnion > 0 ? famInter / famUnion : 0;

  const jdTokens = new Set(jdNorm.split(' ').filter(Boolean));
  let tokInter = 0;
  for (const t of jdTokens) {
    if (ctx.cvTokens.has(t)) tokInter += 1;
  }
  const token_overlap = jdTokens.size > 0 ? tokInter / jdTokens.size : 0;
  const len_ratio = jdTokens.size > 0 ? Math.min(ctx.cvTokens.size / jdTokens.size, 5.0) : 1.0;

  const featureValues = {
    cos_word,
    cos_char,
    matched_skills_cnt,
    jd_skills_cnt,
    skill_coverage,
    skill_jaccard,
    cv_years,
    jd_years,
    years_diff,
    years_ratio,
    same_family,
    family_jaccard,
    token_overlap,
    len_ratio,
  };

  const x = bundle.feature_names.map((name) => featureValues[name] ?? 0);
  const { mean, scale } = bundle.scaler;
  const xScaled = x.map((v, i) => (scale[i] ? (v - mean[i]) / scale[i] : 0));

  const { coef, intercept } = bundle.logreg;
  const logits = intercept.map((b, clsIdx) => {
    const w = coef[clsIdx];
    let z = b;
    for (let j = 0; j < xScaled.length; j += 1) z += w[j] * xScaled[j];
    return z;
  });

  const [pNoFit, pPotential, pGood] = softmax(logits);
  const mlScore = pPotential * 50 + pGood * 100;
  const skillComponent = jd_skills_cnt > 0 ? skill_coverage : Math.min(1, cos_word * 4);
  const domainScore = 100 * (0.55 * skillComponent + 0.25 * same_family + 0.20 * Math.min(1, years_ratio));
  const min_years = EXPERIENCE_MIN_YEARS[job.experience] ?? jd_years;
  const experiencePenalty = EXPERIENCE_PENALTY_PER_YEAR * Math.max(0, min_years - cv_years);
  const percent = Math.round(Math.max(5, Math.min(99, 0.65 * mlScore + 0.35 * domainScore - experiencePenalty)));

  let label = 'No Fit';
  let label_vi = 'Ít phù hợp';
  if (percent >= 65) {
    label = 'Good Fit';
    label_vi = 'Rất phù hợp';
  } else if (percent >= 42) {
    label = 'Potential Fit';
    label_vi = 'Tiềm năng';
  }

  const textSimilarityPct = Math.round(Math.min(100, (cos_word * 2.2 + cos_char * 0.9) * 100));
  const skillCoveragePct = Math.round(skill_coverage * 100);
  const reasons = [];

  if (textSimilarityPct >= 45) {
    reasons.push(`Độ tương đồng ngữ nghĩa CV – JD đạt ${textSimilarityPct}% (TF-IDF Word/Char)`);
  } else {
    reasons.push(`Độ tương đồng nội dung CV – JD ở mức ${textSimilarityPct}%`);
  }

  const totalDisplayedSkills = matched_skills.length + missing_skills.length;
  if (matched_skills.length > 0) {
    reasons.push(
      `Đáp ứng ${matched_skills.length}/${totalDisplayedSkills} kỹ năng (${matched_skills.slice(0, 3).join(', ')}${matched_skills.length > 3 ? '...' : ''})`
    );
  } else if (totalDisplayedSkills > 0) {
    reasons.push(`Chưa trùng khớp kỹ năng cốt lõi (${missing_skills.slice(0, 3).join(', ')})`);
  }

  if (jd_years > 0) {
    reasons.push(
      cv_years >= jd_years
        ? `Kinh nghiệm hồ sơ (~${cv_years} năm) đáp ứng yêu cầu (~${jd_years} năm)`
        : `Kinh nghiệm hồ sơ (~${cv_years} năm) thấp hơn mức yêu cầu (~${jd_years} năm)${
            Math.round(experiencePenalty) > 0 ? `, trừ ${Math.round(experiencePenalty)} điểm` : ''
          }`
    );
  } else if (cv_years > 0) {
    reasons.push(`Hồ sơ ghi nhận ~${cv_years} năm kinh nghiệm thực tế`);
  }

  if (same_family === 1) {
    reasons.push('Cùng định hướng nhóm ngành IT với vị trí tuyển dụng');
  }

  return {
    percent,
    label,
    label_vi,
    probs: {
      no_fit: Math.round(pNoFit * 1000) / 1000,
      potential_fit: Math.round(pPotential * 1000) / 1000,
      good_fit: Math.round(pGood * 1000) / 1000,
    },
    matched_skills,
    missing_skills,
    metrics: {
      text_similarity: textSimilarityPct,
      cos_word: Math.round(cos_word * 1000) / 1000,
      cos_char: Math.round(cos_char * 1000) / 1000,
      skill_coverage: skillCoveragePct,
      skill_jaccard: Math.round(skill_jaccard * 100),
      cv_years,
      jd_years: Math.round(jd_years * 10) / 10,
      same_family: same_family === 1,
      token_overlap: Math.round(token_overlap * 100),
    },
    reasons: reasons.slice(0, 4),
    model_version: bundle.version || '1.0.0',
  };
}

function scoreJobsByAi(jobs, skillsMap, ctx) {
  const out = new Map();
  if (!ctx) return out;
  for (const j of jobs) {
    const skills = skillsMap ? skillsMap.get(j.id) || j.Skills || j.skills || [] : j.Skills || j.skills || [];
    out.set(j.id, scoreJobByAi({ ...j, skills }, ctx));
  }
  return out;
}

module.exports = {
  getAiCandidateContext,
  scoreJobByAi,
  scoreJobsByAi,
};
