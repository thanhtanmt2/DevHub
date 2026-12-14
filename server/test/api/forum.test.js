const { db, api, uid, createAdmin, createCandidate, createProject, addMember } = require('../helpers/factory');

let admin, category;
beforeAll(async () => {
  admin = await createAdmin();
  const res = await api(admin.token).post('/api/forum/categories', { name: `Chuyên mục ${uid()}` });
  expect(res.status).toBe(201);
  category = res.body.data;
});

const createThread = async (author, extra = {}) => {
  const res = await api(author.token).post('/api/forum/threads', { category_id: category.id, title: `Chủ đề ${uid()}`, content: 'Nội dung bài viết', ...extra });
  const thread = res.status === 201 ? await db.ForumThread.findByPk(res.body.data.id) : null;
  const post = thread && (await db.ForumPost.findOne({ where: { thread_id: thread.id } }));
  return { res, thread, post };
};

describe('Đăng và trả lời bài', () => {
  test('khách chỉ đọc được, muốn đăng phải đăng nhập', async () => {
    const { thread } = await createThread(await createCandidate());
    expect((await api().get('/api/forum/overview')).status).toBe(200);
    expect((await api().get(`/api/forum/threads/${thread.id}`)).status).toBe(200);
    expect((await api().get('/api/forum/threads')).status).toBe(200);
    expect((await api().post('/api/forum/threads', { category_id: category.id, title: 'Xin chào', content: 'abc' })).status).toBe(401);
  });

  test('tiêu đề quá ngắn, nội dung trống, không chọn nơi đăng → 400', async () => {
    const author = await createCandidate();
    expect((await createThread(author, { title: 'abc' })).res.status).toBe(400);
    expect((await createThread(author, { content: ' ' })).res.status).toBe(400);
    expect((await createThread(author, { category_id: undefined })).res.status).toBe(400);
  });

  test('trả lời có trích dẫn; chủ đề bị khóa thì không trả lời được', async () => {
    const author = await createCandidate();
    const reader = await createCandidate();
    const { thread, post } = await createThread(author);
    const reply = (body) => api(reader.token).post(`/api/forum/threads/${thread.id}/posts`, body);
    expect((await reply({ content: 'Cảm ơn bạn', quote_post_id: post.id })).status).toBe(201);
    expect((await thread.reload()).reply_count).toBe(1);
    expect(await db.Notification.count({ where: { user_id: author.user.id, type: 'FORUM_REPLY' } })).toBe(1);
    expect((await api(reader.token).put(`/api/forum/threads/${thread.id}/lock`)).status).toBe(403);
    expect((await api(admin.token).put(`/api/forum/threads/${thread.id}/lock`)).status).toBe(200);
    expect((await reply({ content: 'Thêm nữa' })).status).toBe(403);
  });

  test('đăng quá nhanh thì bị chặn (8 bài mỗi phút)', async () => {
    const author = await createCandidate();
    const { thread } = await createThread(author);
    let last;
    for (let i = 0; i < 8; i += 1) last = await api(author.token).post(`/api/forum/threads/${thread.id}/posts`, { content: `Trả lời ${i}` });
    expect(last.status).toBe(429);
  });

  test('chỉ sửa được bài của mình; người khác không xóa được; Admin xóa được', async () => {
    const { post } = await createThread(await createCandidate());
    const other = await createCandidate();
    expect((await api(other.token).put(`/api/forum/posts/${post.id}`, { content: 'Sửa trộm' })).status).toBe(403);
    expect((await api(other.token).delete(`/api/forum/posts/${post.id}`)).status).toBe(403);
    expect((await api(admin.token).delete(`/api/forum/posts/${post.id}`)).status).toBe(200);
  });

  test('thích: không tự thích bài mình, bấm lại thì bỏ thích', async () => {
    const author = await createCandidate();
    const { post } = await createThread(author);
    const reader = await createCandidate();
    const url = `/api/forum/posts/${post.id}/like`;
    expect((await api(author.token).post(url)).status).toBe(400);
    expect((await api(reader.token).post(url)).status).toBe(200);
    expect(await db.ForumPostLike.count({ where: { post_id: post.id } })).toBe(1);
    await api(reader.token).post(url);
    expect(await db.ForumPostLike.count({ where: { post_id: post.id } })).toBe(0);
  });
});

describe('Diễn đàn riêng của dự án', () => {
  test('chỉ thành viên dự án và Admin vào được', async () => {
    const { workspace, job } = await createProject();
    const member = await addMember(workspace, job);
    const outsider = await createCandidate();
    const body = { category_id: undefined, workspace_id: workspace.id };
    expect((await createThread(outsider, body)).res.status).toBe(403);
    const { res, thread } = await createThread(member, body);
    expect(res.status).toBe(201);
    expect((await api().get(`/api/forum/threads/${thread.id}`)).status).toBe(401);
    expect((await api(outsider.token).get(`/api/forum/threads/${thread.id}`)).status).toBe(403);
    expect((await api(admin.token).get(`/api/forum/threads/${thread.id}`)).status).toBe(200);
  });
});

describe('Báo cáo và xử phạt', () => {
  test('báo cáo một lần mỗi bài; đủ 3 lần cảnh cáo thì tài khoản tự khóa', async () => {
    const author = await createCandidate();
    for (let i = 1; i <= 3; i += 1) {
      const { post } = await createThread(author);
      const reporter = await createCandidate();
      const report = () => api(reporter.token).post(`/api/forum/posts/${post.id}/report`, { reason: 'SPAM' });
      expect((await report()).status).toBe(201);
      expect((await report()).status).toBe(409);
      const row = await db.ForumReport.findOne({ where: { post_id: post.id } });
      expect((await api(reporter.token).post(`/api/forum/reports/${row.id}/action`, { warn: true, message: 'Vi phạm' })).status).toBe(403);
      const res = await api(admin.token).post(`/api/forum/reports/${row.id}/action`, { warn: true, message: 'Không đăng quảng cáo' });
      expect(res.body.data).toMatchObject({ warning_count: i, locked: i === 3 });
    }
    expect((await author.user.reload()).status).toBe('LOCKED');
    expect((await api(admin.token).get('/api/forum/warnings')).status).toBe(200);
    expect((await api(admin.token).get('/api/forum/reports')).status).toBe(200);
  });
});

describe('Tin nhắn riêng', () => {
  const send = (from, to, content = 'Chào bạn') => api(from.token).post(`/api/forum/messages/with/${to.user.id}`, { content });

  test('gửi, đọc, thả cảm xúc, thu hồi; người ngoài không đụng được vào tin nhắn', async () => {
    const a = await createCandidate();
    const b = await createCandidate();
    const stranger = await createCandidate();
    const { body, status } = await send(a, b);
    expect(status).toBe(201);
    const { id } = body.data;
    expect((await api(b.token).get('/api/forum/messages/unread-count')).status).toBe(200);
    expect((await api(b.token).get(`/api/forum/messages/with/${a.user.id}`)).status).toBe(200);
    expect((await api(b.token).get('/api/forum/messages/conversations')).status).toBe(200);
    expect((await api(stranger.token).put(`/api/forum/messages/${id}/reaction`, { reaction: '👍' })).status).toBe(404);
    expect((await api(b.token).post(`/api/forum/messages/${id}/recall`)).status).toBe(403);
    expect((await api(a.token).post(`/api/forum/messages/${id}/recall`)).status).toBe(200);
    expect((await api(a.token).post(`/api/forum/messages/${id}/recall`)).status).toBe(400);
  });

  test('không nhắn cho chính mình; bị bỏ qua thì không nhắn được', async () => {
    const a = await createCandidate();
    const b = await createCandidate();
    expect((await send(a, a)).status).toBe(400);
    expect((await api(b.token).post(`/api/forum/members/${a.user.id}/ignore`)).status).toBe(200);
    expect((await send(a, b)).status).toBe(403);
  });
});
