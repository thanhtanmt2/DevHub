const sendEmail = require('../../src/utils/sendEmail');
const { db, api, app, PASSWORD, uid, createUser, createAdmin } = require('../helpers/factory');
const request = require('supertest');

const login = (email, password) => api().post('/api/auth/login', { email, password });
// Mỗi bài dùng một địa chỉ IP riêng để bộ đếm giới hạn của bài này không ảnh hưởng bài khác
let ipSeq = 10;
const fromNewIp = () => { const ip = `10.0.0.${(ipSeq += 1)}`; return (url, body) => request(app).post(url).set('X-Forwarded-For', ip).send(body); };
const lastMailHtml = () => sendEmail.mock.calls.at(-1)[0].html;

describe('Đăng ký và xác thực email', () => {
  test('đăng ký → chưa đăng nhập được → xác thực email → đăng nhập được', async () => {
    const email = `moi.${uid()}@test.local`;
    const res = await api().post('/api/auth/register', { email, password: PASSWORD, full_name: 'Người Mới' });
    expect(res.status).toBe(201);
    expect(res.body.data.email_sent).toBe(true);

    const blocked = await login(email, PASSWORD);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('EMAIL_NOT_VERIFIED');

    const token = lastMailHtml().match(/verify-email\/([a-f0-9]{64})/)[1];
    expect((await api().get(`/api/auth/verify-email/${token}`)).status).toBe(200);
    expect((await api().get(`/api/auth/verify-email/${token}`)).status).toBe(400); // link chỉ dùng một lần
    expect((await login(email, PASSWORD)).status).toBe(200);
  });

  test('mật khẩu lưu dạng băm, không lưu nguyên văn', async () => {
    const email = `bam.${uid()}@test.local`;
    await api().post('/api/auth/register', { email, password: PASSWORD, full_name: 'Băm' });
    const user = await db.User.findOne({ where: { email } });
    expect(user.password_hash).toMatch(/^\$2[aby]\$12\$/);
  });

  test('email đã dùng → 409; tự đăng ký quyền Admin → 400', async () => {
    const { user } = await createUser();
    const body = { password: PASSWORD, full_name: 'X' };
    expect((await api().post('/api/auth/register', { ...body, email: user.email })).status).toBe(409);
    expect((await api().post('/api/auth/register', { ...body, email: `ad.${uid()}@test.local`, role: 'ADMIN' })).status).toBe(400);
  });

  test.each([
    ['email sai định dạng', { email: 'abc', password: PASSWORD, full_name: 'X' }],
    ['mật khẩu dưới 8 ký tự', { email: 'a@test.local', password: '1234567', full_name: 'X' }],
    ['thiếu họ tên', { email: 'a@test.local', password: PASSWORD }],
  ])('%s → 422', async (_name, body) => {
    expect((await fromNewIp()('/api/auth/register', body)).status).toBe(422);
  });

  test('link xác thực hết hạn → 400 kèm mã VERIFY_TOKEN_EXPIRED', async () => {
    const { user } = await createUser('CANDIDATE', { email_verified: false, email_verify_token: uid(), email_verify_expires: new Date(Date.now() - 1000) });
    const res = await api().get(`/api/auth/verify-email/${user.email_verify_token}`);
    expect(res.body.code).toBe('VERIFY_TOKEN_EXPIRED');
  });
});

describe('Đăng nhập', () => {
  test('đúng thông tin thì nhận access token và cookie HttpOnly, không lộ mật khẩu băm', async () => {
    const { user } = await createUser();
    const res = await login(user.email, PASSWORD);
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.body.data.user.password_hash).toBeUndefined();
    expect(res.headers['set-cookie'][0]).toMatch(/refreshToken=.*HttpOnly.*SameSite=Strict/);
  });

  test('sai mật khẩu và email không tồn tại trả về cùng một thông báo', async () => {
    const { user } = await createUser();
    const a = await login(user.email, 'SaiMatKhau1');
    const b = await login(`khong.co.${uid()}@test.local`, 'SaiMatKhau1');
    expect([a.status, b.status]).toEqual([401, 401]);
    expect(a.body.message).toBe(b.body.message);
  });

  test('tài khoản bị khóa không đăng nhập được, token cũ cũng mất hiệu lực', async () => {
    const { user, token } = await createUser();
    await user.update({ status: 'LOCKED' });
    expect((await login(user.email, PASSWORD)).status).toBe(403);
    expect((await api(token).get('/api/auth/me')).status).toBe(403);
  });

  test('sai 8 lần thì bị chặn, nhập đúng cũng phải chờ; người khác không bị ảnh hưởng', async () => {
    const { user } = await createUser();
    const other = await createUser();
    const post = fromNewIp();
    const attempt = (password, email = user.email) => post('/api/auth/login', { email, password });
    for (let i = 0; i < 8; i += 1) expect((await attempt('SaiMatKhau1')).status).toBe(401);
    const blocked = await attempt(PASSWORD);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await attempt(PASSWORD, other.user.email)).status).toBe(200);
  });

  test('thử nhiều email khác nhau từ một IP: sau 40 lần lỗi thì chặn cả IP', async () => {
    const post = fromNewIp();
    for (let i = 0; i < 40; i += 1) expect((await post('/api/auth/login', { email: `email-sai-${i}`, password: 'x' })).status).toBe(422);
    expect((await post('/api/auth/login', { email: 'email-sai-41', password: 'x' })).status).toBe(429);
  });
});

describe('Phiên đăng nhập', () => {
  const cookieOf = (res) => res.headers['set-cookie'][0].split(';')[0];
  const refresh = (cookie) => request(app).post('/api/auth/refresh').set('Cookie', cookie);

  test('làm mới token bằng cookie; đăng xuất rồi thì cookie cũ không dùng được', async () => {
    const { user } = await createUser();
    const cookie = cookieOf(await login(user.email, PASSWORD));
    expect((await refresh(cookie)).body.data.accessToken).toBeTruthy();
    expect((await request(app).post('/api/auth/logout').set('Cookie', cookie)).status).toBe(200);
    expect((await refresh(cookie)).status).toBe(401);
    expect((await api().post('/api/auth/refresh')).status).toBe(401);
  });

  test('đổi mật khẩu: sai mật khẩu cũ bị chặn, đổi xong thì thiết bị khác bị đăng xuất', async () => {
    const { user, token } = await createUser();
    const phone = cookieOf(await login(user.email, PASSWORD));
    const laptop = cookieOf(await login(user.email, PASSWORD));
    const change = (body) => request(app).put('/api/auth/me/password').set('Authorization', `Bearer ${token}`).set('Cookie', laptop).send(body);
    expect((await change({ current_password: 'SaiMatKhau1', new_password: 'MatKhauMoi@1' })).status).toBe(400);
    expect((await change({ current_password: PASSWORD, new_password: PASSWORD })).status).toBe(400);
    expect((await change({ current_password: PASSWORD, new_password: 'MatKhauMoi@1' })).status).toBe(200);
    expect((await refresh(phone)).status).toBe(401);
    expect((await refresh(laptop)).status).toBe(200);
    expect((await login(user.email, 'MatKhauMoi@1')).status).toBe(200);
  });

  test('xem và đăng xuất thiết bị khác', async () => {
    const { user, token } = await createUser();
    await login(user.email, PASSWORD);
    await login(user.email, PASSWORD);
    const list = await api(token).get('/api/auth/me/sessions');
    expect(list.body.data).toHaveLength(2);
    expect((await api(token).delete(`/api/auth/me/sessions/${list.body.data[0].id}`)).status).toBe(200);
    expect((await api(token).delete('/api/auth/me/sessions')).status).toBe(200);
    expect((await api(token).get('/api/auth/me/sessions')).body.data).toHaveLength(0);
  });
});

describe('Quên mật khẩu', () => {
  test('gửi link, đặt lại được một lần, link cũ mất hiệu lực', async () => {
    const { user } = await createUser();
    expect((await api().post('/api/auth/forgot-password', { email: user.email })).status).toBe(200);
    const token = lastMailHtml().match(/reset-password\/([a-f0-9]{64})/)[1];
    const url = `/api/auth/reset-password/${token}`;
    expect((await api().post(url, { password: 'MatKhauMoi@1' })).status).toBe(200);
    expect((await api().post(url, { password: 'MatKhauMoi@2' })).status).toBe(400);
    expect((await login(user.email, 'MatKhauMoi@1')).status).toBe(200);
  });

  test('email không tồn tại vẫn trả lời như thường để không lộ ai đã đăng ký', async () => {
    const { user } = await createUser();
    const a = await api().post('/api/auth/forgot-password', { email: user.email });
    const b = await api().post('/api/auth/forgot-password', { email: `la.${uid()}@test.local` });
    expect(b.status).toBe(200);
    expect(b.body.message).toBe(a.body.message);
  });
});

describe('Xác minh 2 bước', () => {
  const code = () => sendEmail.mock.calls.at(-1)[0].subject.match(/\d{6}/)[0];

  test('bật 2 bước → đăng nhập phải nhập mã → tắt bằng mật khẩu', async () => {
    const { user, token } = await createUser();
    const http = api(token);
    const sent = await http.post('/api/auth/me/2fa/send-code');
    expect((await http.post('/api/auth/me/2fa/enable', { challenge: sent.body.data.challenge, code: code() })).status).toBe(200);

    const step1 = await login(user.email, PASSWORD);
    expect(step1.body.data.requires_2fa).toBe(true);
    expect(step1.body.data.accessToken).toBeUndefined();
    const good = code();
    const bad = good === '000000' ? '111111' : '000000';
    expect((await api().post('/api/auth/login/2fa', { challenge: step1.body.data.challenge, code: bad })).status).toBe(400);
    const step2 = await api().post('/api/auth/login/2fa', { challenge: step1.body.data.challenge, code: good });
    expect(step2.body.data.accessToken).toBeTruthy();

    expect((await http.post('/api/auth/me/2fa/disable', { password: 'SaiMatKhau1' })).status).toBe(400);
    expect((await http.post('/api/auth/me/2fa/disable', { password: PASSWORD })).status).toBe(200);
  });
});

describe('Kiểm tra quyền truy cập', () => {
  test.each([
    ['get', '/api/auth/me'],
    ['get', '/api/admin/users'],
    ['get', '/api/candidates/profile'],
    ['get', '/api/employer/jobs'],
    ['get', '/api/notifications'],
    ['post', '/api/applications'],
  ])('chưa đăng nhập: %s %s → 401', async (method, url) => {
    expect((await api()[method](url)).status).toBe(401);
  });

  test('token hỏng → 401', async () => {
    expect((await api('khong-phai-token').get('/api/auth/me')).status).toBe(401);
  });

  test('mỗi vai trò chỉ vào được khu vực của mình', async () => {
    const areas = { ADMIN: '/api/admin/users', CANDIDATE: '/api/candidates/skills', EMPLOYER: '/api/employer/company' };
    for (const role of Object.keys(areas)) {
      const { token } = await createUser(role);
      for (const [owner, url] of Object.entries(areas)) {
        const { status } = await api(token).get(url);
        if (owner === role) expect(status).not.toBe(403);
        else expect(status).toBe(403);
      }
    }
  });
});

describe('Admin quản lý tài khoản', () => {
  test('khóa / mở khóa, kích hoạt, đổi vai trò, và không tự khóa chính mình', async () => {
    const admin = await createAdmin();
    const http = api(admin.token);
    const { user } = await createUser();
    expect((await http.put(`/api/admin/users/${user.id}/toggle-status`, { reason: 'Vi phạm' })).status).toBe(200);
    expect((await user.reload()).status).toBe('LOCKED');
    await http.put(`/api/admin/users/${user.id}/toggle-status`);
    expect((await user.reload()).status).toBe('ACTIVE');
    expect((await http.put(`/api/admin/users/${user.id}/role`, { role: 'EMPLOYER' })).status).toBe(200);
    expect((await http.put(`/api/admin/users/${user.id}/role`, { role: 'VUA' })).status).toBe(422);
    expect((await http.put(`/api/admin/users/${admin.user.id}/toggle-status`)).status).toBe(400);
    expect((await http.put(`/api/admin/users/${admin.user.id}/role`, { role: 'CANDIDATE' })).status).toBe(400);
    const waiting = await createUser('CANDIDATE', { status: 'INACTIVE', email_verified: false });
    expect((await http.put(`/api/admin/users/${waiting.user.id}/activate`)).status).toBe(200);
    expect((await http.get('/api/admin/users')).status).toBe(200);
  });
});

describe('Thông tin cá nhân', () => {
  test('cập nhật hợp lệ thì lưu, dữ liệu sai thì từ chối', async () => {
    const { token } = await createUser();
    const http = api(token);
    const ok = { full_name: 'Đào Văn A', phone: '0912345678', gender: 'MALE', date_of_birth: '2003-01-02' };
    expect((await http.put('/api/auth/me/profile', ok)).status).toBe(200);
    expect((await http.get('/api/auth/me')).body.data.full_name).toBe('Đào Văn A');
    for (const bad of [{ full_name: 'A' }, { ...ok, phone: '123' }, { ...ok, date_of_birth: '2999-01-01' }, { ...ok, gender: 'KHAC-LA' }]) {
      expect((await http.put('/api/auth/me/profile', bad)).status).toBe(400);
    }
  });

  test('ảnh đại diện chỉ nhận ảnh đã tải lên hệ thống', async () => {
    const { token } = await createUser();
    expect((await api(token).put('/api/auth/me/avatar', { avatar_url: 'https://la.com/x.png' })).status).toBe(400);
    expect((await api(token).put('/api/auth/me/avatar', { avatar_url: '/uploads/images/a.png' })).status).toBe(200);
  });
});
