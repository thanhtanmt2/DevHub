import DashboardShell from '@/components/common/DashboardShell';

const navItems = [
  { to: '/admin', label: 'Tổng quan', icon: 'home', end: true },
  { to: '/admin/users', label: 'Quản lý người dùng', icon: 'users', group: 'Người dùng' },
  { to: '/admin/candidates', label: 'Hồ sơ ứng viên', icon: 'user', group: 'Người dùng' },
  { to: '/admin/companies', label: 'Xác thực doanh nghiệp', icon: 'verified', group: 'Người dùng' },
  { to: '/admin/jobs', label: 'Duyệt tin tuyển dụng', icon: 'clipboard', group: 'Tuyển dụng' },
  { to: '/admin/skills', label: 'Danh mục kỹ năng', icon: 'skills', group: 'Tuyển dụng' },
  { to: '/admin/projects', label: 'Dự án nội bộ', icon: 'folder', group: 'Dự án' },
  { to: '/admin/payments', label: 'Thanh toán', icon: 'card', group: 'Dự án' },
  { to: '/admin/stats', label: 'Thống kê', icon: 'chart', group: 'Hệ thống' },
  { to: '/admin/logs', label: 'Nhật ký hệ thống', icon: 'document', group: 'Hệ thống' },
];

export default function AdminLayout() {
  return <DashboardShell title="Quản trị hệ thống" items={navItems} />;
}
