const { assertWorkspaceOpen } = require('../../src/utils/workspaceAccess');

describe('assertWorkspaceOpen', () => {
  test('Workspace đã đóng thì không cho thay đổi', () => {
    expect(() => assertWorkspaceOpen({ status: 'CLOSED' })).toThrow(expect.objectContaining({ statusCode: 400, code: 'WORKSPACE_CLOSED' }));
  });
  test('Workspace đang hoạt động thì cho qua', () => {
    expect(() => assertWorkspaceOpen({ status: 'ACTIVE' })).not.toThrow();
  });
});
