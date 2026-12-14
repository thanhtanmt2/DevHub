jest.mock('../../src/utils/sendEmail', () => jest.fn().mockResolvedValue(undefined));
const jwt = require('jsonwebtoken');
const sendEmail = require('../../src/utils/sendEmail');
const { issueChallenge, verifyChallenge, readChallengeUser, maskEmail } = require('../../src/utils/twoFactor');

const newUser = (() => { let n = 0; return () => ({ id: `user-${(n += 1)}`, email: 'minh@test.local', full_name: 'Minh' }); })();
const sentCode = () => sendEmail.mock.calls.at(-1)[0].subject.match(/\d{6}/)[0];
const wrong = (code) => (code === '000000' ? '111111' : '000000');

describe('Xác minh 2 bước', () => {
  test('mã đúng trả về id người dùng và chỉ dùng được một lần', async () => {
    const user = newUser();
    const challenge = await issueChallenge(user, 'login');
    const code = sentCode();
    expect(verifyChallenge(challenge, code, 'login')).toBe(user.id);
    expect(() => verifyChallenge(challenge, code, 'login')).toThrow(expect.objectContaining({ statusCode: 401 }));
  });

  test('mã sai bị từ chối và báo số lần còn lại', async () => {
    const challenge = await issueChallenge(newUser(), 'login');
    expect(() => verifyChallenge(challenge, wrong(sentCode()), 'login')).toThrow(/còn 4 lần/);
  });

  test('sai 5 lần thì khóa, nhập đúng cũng không được nữa', async () => {
    const challenge = await issueChallenge(newUser(), 'login');
    const code = sentCode();
    for (let i = 0; i < 5; i += 1) expect(() => verifyChallenge(challenge, wrong(code), 'login')).toThrow();
    expect(() => verifyChallenge(challenge, code, 'login')).toThrow(expect.objectContaining({ statusCode: 429 }));
  });

  test('mã cấp cho việc khác thì không dùng được', async () => {
    const challenge = await issueChallenge(newUser(), 'enable');
    expect(() => verifyChallenge(challenge, sentCode(), 'login')).toThrow(expect.objectContaining({ statusCode: 400 }));
  });

  test('challenge bị sửa (ký bằng khóa khác) bị từ chối', () => {
    const forged = jwt.sign({ id: 'admin', nonce: 'x', purpose: 'login' }, 'khoa-khac');
    expect(() => verifyChallenge(forged, '123456', 'login')).toThrow(expect.objectContaining({ statusCode: 401 }));
    expect(() => readChallengeUser(forged, 'login')).toThrow(expect.objectContaining({ statusCode: 400 }));
  });

  test('gửi lại trong vòng 1 phút bị chặn', async () => {
    const user = newUser();
    await issueChallenge(user, 'login');
    await expect(issueChallenge(user, 'login')).rejects.toMatchObject({ statusCode: 429 });
  });

  test('gửi thư lỗi thì báo 502 thay vì cấp challenge', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    sendEmail.mockRejectedValueOnce(new Error('SMTP'));
    await expect(issueChallenge(newUser(), 'login')).rejects.toMatchObject({ statusCode: 502 });
  });

  test('che bớt email khi hiển thị', () => {
    expect(maskEmail('minhnhut@test.local')).toBe('mi******@test.local');
  });
});
