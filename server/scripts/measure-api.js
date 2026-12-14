// Đo thời gian phản hồi của 4 API chính, mỗi API 20 lần, và riêng thời gian trả danh sách việc làm có điểm AI.
//   npm run measure:api                                          đo máy chủ ở máy (http://localhost:5000)
//   npm run measure:api -- https://devhubvn.up.railway.app       đo trang đang chạy thật
//
// Cần một tài khoản ứng viên đang tham gia ít nhất một Workspace (đặt qua biến môi trường, không ghi vào mã nguồn):
//   MEASURE_EMAIL, MEASURE_PASSWORD
//
// Không tạo hay sửa dữ liệu, ngoài một lần đăng nhập và 20 lượt xem cộng vào tin tuyển dụng được đo. Các lần gọi chạy lần lượt, đo từ lúc gửi tới khi nhận xong nội dung.
// Kết quả in ra màn hình và lưu vào reports/api-timing-<ngày giờ>.md (kèm từng lần đo).
const fs = require('fs');
const path = require('path');

const BASE = (process.argv[2] || 'http://localhost:5000').replace(/\/+$/, '');
const RUNS = 20;
const LIMIT_MS = 1000;

let token = '';

async function call(url, options = {}) {
  const started = performance.now();
  const res = await fetch(BASE + url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(60000),
  });
  const text = await res.text();
  const ms = performance.now() - started;
  if (!res.ok) throw new Error(`${options.method || 'GET'} ${url} trả về ${res.status}: ${text.slice(0, 200)}`);
  return { ms, body: JSON.parse(text) };
}

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
// Phân vị 95 theo thứ hạng: giá trị nhỏ nhất mà ít nhất 95% số lần đo không vượt quá
const p95 = (list) => [...list].sort((a, b) => a - b)[Math.ceil(list.length * 0.95) - 1];
const r = (n) => Math.round(n);
const pct = (n, total) => `${((n / total) * 100).toFixed(1).replace('.', ',')}%`;

async function main() {
  const { MEASURE_EMAIL: email, MEASURE_PASSWORD: password } = process.env;
  if (!email || !password) throw new Error('Thiếu MEASURE_EMAIL và MEASURE_PASSWORD (tài khoản ứng viên để đo)');

  const login = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  token = login.body.data?.accessToken || login.body.accessToken;
  if (!token) throw new Error('Không đăng nhập được (tài khoản bật xác minh 2 bước thì không dùng để đo được)');

  const job = (await call('/api/jobs')).body.data?.[0];
  const workspace = (await call('/api/candidates/workspaces')).body.data?.[0];
  if (!job) throw new Error('Không có tin tuyển dụng nào để đo');
  if (!workspace) throw new Error('Tài khoản này chưa tham gia Workspace nào');
  const workspaceId = workspace.workspace_id || workspace.Workspace?.id;

  const RECOMMEND = 'Gợi ý việc làm (có điểm AI)';
  const apis = [
    ['Tìm việc làm', '/api/jobs'],
    ['Chi tiết việc làm', `/api/jobs/${job.id}`],
    [RECOMMEND, '/api/home/recommended-jobs'],
    ['Bảng công việc của Workspace', `/api/tasks/workspace/${workspaceId}`],
  ];

  const startedAt = new Date();
  const results = [];
  for (const [name, url] of apis) {
    const times = [];
    for (let i = 0; i < RUNS; i += 1) {
      const { ms, body } = await call(url);
      if (name === RECOMMEND && !body.personalized) throw new Error('API gợi ý không trả điểm AI cho tài khoản này (hồ sơ chưa đủ dữ liệu)');
      times.push(ms);
    }
    results.push({ name, url, times });
    console.log(`${name.padEnd(32)} giữa ${r(median(times))} ms | 95% ≤ ${r(p95(times))} ms | lâu nhất ${r(Math.max(...times))} ms`);
  }
  await call('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});

  const all = results.flatMap((x) => x.times);
  const fast = all.filter((t) => t <= LIMIT_MS).length;
  const rec = results.find((x) => x.name === RECOMMEND).times;
  const recNext = rec.slice(1); // lần đầu không tính vào chỉ số gợi ý
  const apiOk = fast / all.length >= 0.95;
  const recOk = Math.max(...recNext) <= LIMIT_MS;

  const stamp = new Date(startedAt.getTime() + 7 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
  const report = [
    '# Thời gian phản hồi API',
    '',
    `- Địa chỉ đo: ${BASE}`,
    `- Thời điểm: ${stamp} (giờ Việt Nam)`,
    `- Cách đo: gọi lần lượt, mỗi API ${RUNS} lần, tính từ lúc gửi tới khi nhận xong nội dung, gồm cả đường truyền từ máy đo`,
    '- Lệnh: `npm run measure:api` (server/scripts/measure-api.js)',
    '',
    '| API | Giữa (ms) | 95% không quá (ms) | Lâu nhất (ms) | Số lần ≤ 1 giây |',
    '|---|---|---|---|---|',
    ...results.map((x) => `| ${x.name} | ${r(median(x.times))} | ${r(p95(x.times))} | ${r(Math.max(...x.times))} | ${x.times.filter((t) => t <= LIMIT_MS).length}/${RUNS} |`),
    '',
    `**Toàn bộ:** ${fast}/${all.length} lần không quá 1 giây (${pct(fast, all.length)}), mục tiêu 95%: ${apiOk ? 'đạt' : 'CHƯA ĐẠT'}.`,
    '',
    `**Danh sách gợi ý việc làm:** lần đầu ${r(rec[0])} ms; ${recNext.length} lần sau lâu nhất ${r(Math.max(...recNext))} ms, mục tiêu 1 giây (không tính lần đầu): ${recOk ? 'đạt' : 'CHƯA ĐẠT'}.`,
    '',
    '## Từng lần đo (ms)',
    '',
    ...results.map((x) => `- ${x.name}: ${x.times.map(r).join(', ')}`),
    '',
  ].join('\n');

  const dir = path.join(__dirname, '../reports');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `api-timing-${stamp.replace(/[: ]/g, '-')}.md`);
  fs.writeFileSync(file, report);

  console.log(`\nToàn bộ: ${fast}/${all.length} lần ≤ 1 giây (${pct(fast, all.length)}) → ${apiOk ? 'đạt' : 'CHƯA ĐẠT'}`);
  console.log(`Gợi ý việc làm: lần đầu ${r(rec[0])} ms, các lần sau lâu nhất ${r(Math.max(...recNext))} ms → ${recOk ? 'đạt' : 'CHƯA ĐẠT'}`);
  console.log(`Đã lưu ${file}`);
  if (!apiOk || !recOk) process.exitCode = 1;
}

main().catch((err) => { console.error('Không đo được:', err.message); process.exit(1); });
