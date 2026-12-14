import { useSyncExternalStore } from 'react';
import Icon from '@/components/common/Icon';

const subscribe = (onChange) => {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
};

// Thanh báo mất mạng: hiện suốt lúc trình duyệt offline, tự ẩn khi có mạng lại.
// Đặt ở cạnh dưới để không che thanh điều hướng; trên điện thoại chừa góc phải cho nút hỗ trợ.
export default function OfflineBanner() {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine);
  if (online) return null;
  return (
    <div
      role="alert"
      className="fixed bottom-6 left-4 right-24 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-[210] flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-lg"
    >
      <Icon name="alert" className="w-5 h-5 shrink-0 text-amber-600" />
      <p><span className="font-semibold">Mất kết nối mạng.</span> Vui lòng kiểm tra đường truyền.</p>
    </div>
  );
}
