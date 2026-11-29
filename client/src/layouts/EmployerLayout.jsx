import DashboardShell from '@/components/common/DashboardShell';

const navItems = [
  { to: '/employer', label: 'Tổng quan', icon: 'home', end: true, group: 'Doanh nghiệp' },
  { to: '/employer/company', label: 'Hồ sơ doanh nghiệp', icon: 'building', group: 'Doanh nghiệp' },
  { to: '/employer/jobs', label: 'Tin tuyển dụng & hồ sơ', icon: 'briefcase', group: 'Tuyển dụng' },
  { to: '/employer/candidates', label: 'Tìm ứng viên', icon: 'search', group: 'Tuyển dụng' },
];

export default function EmployerLayout() {
  return <DashboardShell title="Nhà tuyển dụng" items={navItems} />;
}
