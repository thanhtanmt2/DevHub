import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, MutationCache } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import { GoogleOAuthProvider } from '@react-oauth/google';
import App from './App';
import './index.css';
import { IconBadge } from '@/components/common/Icon';
import { refreshScreens, listenOtherTabs } from '@/utils/refreshScreens';
import { setupVietnameseFormMessages } from '@/utils/formMessages';

// Initialize dark mode from localStorage
const initTheme = () => {
  if (localStorage.theme === 'dark' ||
    (!('theme' in localStorage) && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
    document.documentElement.classList.add('dark');
  }
};
initTheme();
setupVietnameseFormMessages();

const queryClient = new QueryClient({
  mutationCache: new MutationCache({
    // Chờ trang xử lý xong phần của nó (đóng hộp thoại, chuyển trang...) rồi làm mới những gì đang hiện
    onSuccess: (_data, _variables, _context, mutation) => {
      if (!mutation.meta?.noRefresh) setTimeout(() => refreshScreens(queryClient));
    },
  }),
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 1000 * 60 * 5, // 5 minutes
    },
  },
});
listenOtherTabs(queryClient);

// ErrorBoundary để bắt lỗi crash thay vì màn hình trắng
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, info) {
    console.error('App crashed:', error, info.componentStack);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-8 bg-gray-50">
          <IconBadge name="alert" size="lg" tone="red" />
          <h1 className="text-2xl font-bold text-gray-800">Đã xảy ra lỗi</h1>
          <p className="text-gray-500 text-center max-w-md">
            Trang gặp sự cố. Vui lòng tải lại trang, nếu vẫn lỗi hãy thử lại sau ít phút.
          </p>
          <button
            onClick={() => { this.setState({ hasError: false, error: null }); window.location.reload(); }}
            className="px-6 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700"
          >
            Tải lại trang
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <GoogleOAuthProvider clientId={import.meta.env.VITE_GOOGLE_CLIENT_ID}>
          <QueryClientProvider client={queryClient}>
            <App />
            <Toaster
              position="top-right"
              // Thanh điều hướng cao 64–72px: đẩy thông báo xuống dưới nó để không che các mục (Dashboard, tin nhắn, chuông...)
              containerStyle={{ top: 88 }}
              toastOptions={{
                duration: 4000,
                // overflowWrap: tên tệp, email dài không có dấu cách vẫn xuống dòng thay vì tràn ra ngoài
                style: { borderRadius: '10px', background: '#333', color: '#fff', maxWidth: 'min(400px, calc(100vw - 32px))', overflowWrap: 'anywhere' },
              }}
            />
          </QueryClientProvider>
        </GoogleOAuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
);

