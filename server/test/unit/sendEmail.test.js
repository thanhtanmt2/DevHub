const sendEmail = require('../../src/utils/sendEmail');

const mail = { to: 'a@test.local, b@test.local', subject: 'Chủ đề', html: '<p>Nội dung</p>' };
const env = { ...process.env };

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  global.fetch = jest.fn().mockResolvedValue({ ok: true });
});
afterEach(() => { process.env = { ...env }; jest.restoreAllMocks(); });

describe('sendEmail', () => {
  test('EMAIL_DISABLED=true chặn mọi thư, kể cả khi đã cấu hình Brevo', async () => {
    Object.assign(process.env, { EMAIL_DISABLED: 'true', BREVO_API_KEY: 'khoa-gia' });
    await sendEmail(mail);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('có BREVO_API_KEY thì gửi qua Brevo và tách nhiều người nhận', async () => {
    Object.assign(process.env, { EMAIL_DISABLED: '', BREVO_API_KEY: 'khoa-gia', EMAIL_FROM: 'devhub@test.local' });
    await sendEmail(mail);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.to).toEqual([{ email: 'a@test.local' }, { email: 'b@test.local' }]);
    expect(body.sender.email).toBe('devhub@test.local');
  });

  test('không gửi tới địa chỉ mẫu @demo.devhub.vn, người nhận thật vẫn được gửi', async () => {
    Object.assign(process.env, { EMAIL_DISABLED: '', BREVO_API_KEY: 'khoa-gia', EMAIL_FROM: 'devhub@test.local' });
    await sendEmail({ ...mail, to: 'nd01@demo.devhub.vn' });
    expect(fetch).not.toHaveBeenCalled();
    await sendEmail({ ...mail, to: 'nd01@demo.devhub.vn, a@test.local' });
    expect(JSON.parse(fetch.mock.calls[0][1].body).to).toEqual([{ email: 'a@test.local' }]);
  });

  test('Brevo trả lỗi thì ném lỗi cho nơi gọi xử lý', async () => {
    Object.assign(process.env, { EMAIL_DISABLED: '', BREVO_API_KEY: 'khoa-gia', EMAIL_FROM: 'devhub@test.local' });
    fetch.mockResolvedValueOnce({ ok: false, status: 401, text: async () => 'unauthorized' });
    await expect(sendEmail(mail)).rejects.toThrow(/401/);
  });

  test('isConfigured chỉ đúng khi có Brevo hoặc đủ tài khoản SMTP', () => {
    Object.assign(process.env, { BREVO_API_KEY: '', EMAIL_USER: 'x', EMAIL_PASS: '' });
    expect(sendEmail.isConfigured()).toBe(false);
    process.env.EMAIL_PASS = 'y';
    expect(sendEmail.isConfigured()).toBe(true);
  });
});
