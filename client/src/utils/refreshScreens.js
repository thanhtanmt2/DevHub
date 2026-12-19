// Làm mới dữ liệu đang hiện trên màn hình để người dùng không phải bấm F5:
//  - sau mỗi thao tác thành công (main.jsx gọi cho mọi useMutation, trừ mutation có meta.noRefresh)
//  - khi có thông báo mới, tức là người khác vừa thay đổi gì đó liên quan đến mình (Navbar.jsx)
//  - ở các tab DevHub khác đang mở trong cùng trình duyệt

// Chỉ đánh dấu là cũ, không tải lại ngay: 'job' và 'forum-thread' mỗi lần tải là máy chủ cộng một lượt xem,
// hai dữ liệu còn lại được nạp vào form đang nhập nên tải lại giữa chừng có thể làm mất chữ chưa lưu.
const NO_REFETCH = new Set(['job', 'forum-thread', 'admin-project-evaluations', 'me']);

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('devhub-data') : null;

const refreshThisTab = (queryClient) => {
  const passive = ({ queryKey }) => NO_REFETCH.has(queryKey[0]);
  // Trang vừa tự yêu cầu tải lại truy vấn này rồi thì không tải thêm lần nữa
  const alreadyRefreshing = ({ state }) => state.isInvalidated && state.fetchStatus === 'fetching';
  queryClient.invalidateQueries({ predicate: (q) => !passive(q) && !alreadyRefreshing(q) });
  queryClient.invalidateQueries({ predicate: passive, refetchType: 'none' });
};

export const refreshScreens = (queryClient) => {
  refreshThisTab(queryClient);
  channel?.postMessage('changed');
};

export const listenOtherTabs = (queryClient) => {
  if (channel) channel.onmessage = () => refreshThisTab(queryClient);
};

// Dùng khi chỉ tab này cần làm mới (mỗi tab tự nhận thông báo mới của nó)
export { refreshThisTab };
