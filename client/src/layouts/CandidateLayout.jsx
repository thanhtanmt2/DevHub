import DashboardShell from '@/components/common/DashboardShell';

const navItems = [
  { to: '/candidate', label: 'Tổng quan', icon: 'home', end: true, group: 'Cá nhân' },
  { to: '/candidate/profile', label: 'Hồ sơ năng lực', icon: 'user', group: 'Cá nhân' },
  { to: '/candidate/applications', label: 'Hồ sơ ứng tuyển', icon: 'clipboard', group: 'Việc làm' },
  { to: '/candidate/saved', label: 'Việc làm đã lưu', icon: 'heart', group: 'Việc làm' },
  { to: '/candidate/workspaces', label: 'Dự án của tôi', icon: 'workspace', group: 'Việc làm' },
];

export default function CandidateLayout() {
  return <DashboardShell title="Ứng viên" items={navItems} />;
}
