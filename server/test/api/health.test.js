const { api } = require('../helpers/factory');

describe('Ứng dụng', () => {
  test('GET /api/health trả về trạng thái đang chạy', async () => {
    const res = await api().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });
});
