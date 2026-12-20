import { Routes, Route, Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';

// Layouts
import PublicLayout from '@/layouts/PublicLayout';
import CandidateLayout from '@/layouts/CandidateLayout';
import EmployerLayout from '@/layouts/EmployerLayout';
import AdminLayout from '@/layouts/AdminLayout';

// Auth pages
import ForgotPasswordPage from '@/pages/auth/ForgotPasswordPage';
import ResetPasswordPage from '@/pages/auth/ResetPasswordPage';
import VerifyEmailPage from '@/pages/auth/VerifyEmailPage';

// Modals
import AuthModal from '@/components/auth/AuthModal';

// Public pages
import HomePage from '@/pages/public/HomePage';
import JobsPage from '@/pages/public/JobsPage';
import ProjectsPage from '@/pages/public/ProjectsPage';
import JobDetailPage from '@/pages/public/JobDetailPage';
import ProjectJobDetailPage from '@/pages/public/ProjectJobDetailPage';
import AccountPage from '@/pages/public/AccountPage';
import InterviewerPortalPage from '@/pages/public/InterviewerPortalPage';

// Candidate pages
import CandidateDashboard from '@/pages/candidate/CandidateDashboard';
import ProfilePage from '@/pages/candidate/ProfilePage';
import MyApplicationsPage from '@/pages/candidate/MyApplicationsPage';
import SavedJobsPage from '@/pages/candidate/SavedJobsPage';
import { ForumHomePage, ForumCategoryPage, ForumThreadPage, ForumNewThreadPage } from '@/pages/forum/ForumPages';
import { ForumMessagesPage, ForumSavedPage, ForumReportsPage } from '@/pages/forum/ForumSocialPages';
import MyWorkspacesPage from '@/pages/candidate/MyWorkspacesPage';

// Workspace (dùng chung cho Ứng viên và Admin, quyền được kiểm tra bên trong)
import WorkspacePage from '@/pages/workspace/WorkspacePage';

// Employer pages
import EmployerDashboard from '@/pages/employer/EmployerDashboard';
import ManageJobsPage from '@/pages/employer/ManageJobsPage';
import SearchCandidatesPage from '@/pages/employer/SearchCandidatesPage';
import EmployerJobDetailPage from '@/pages/employer/EmployerJobDetailPage';
import CandidateDetailPage from '@/pages/employer/CandidateDetailPage';
import CompanyPage from '@/pages/employer/CompanyPage';

// Admin pages
import AdminDashboard from '@/pages/admin/AdminDashboard';
import ManageUsersPage from '@/pages/admin/ManageUsersPage';
import ManageSkillsPage from '@/pages/admin/ManageSkillsPage';
import AdminManageJobsPage from '@/pages/admin/ManageJobsPage';
import ManageCompaniesPage from '@/pages/admin/ManageCompaniesPage';
import InternalProjectsPage from '@/pages/admin/InternalProjectsPage';
import ProjectJobsPage from '@/pages/admin/ProjectJobsPage';
import ProjectJobFormPage from '@/pages/admin/ProjectJobFormPage';
import ScheduleInterviewPage from '@/pages/admin/ScheduleInterviewPage';
import ManageInterviewersPage from '@/pages/admin/ManageInterviewersPage';
import ProjectEvaluationPage from '@/pages/admin/ProjectEvaluationPage';
import PaymentsPage from '@/pages/admin/PaymentsPage';
import StatsPage from '@/pages/admin/StatsPage';
import SystemLogsPage from '@/pages/admin/SystemLogsPage';


// Components
import ProtectedRoute from '@/components/common/ProtectedRoute';
import LoadingSpinner from '@/components/common/LoadingSpinner';
import SupportWidget from '@/components/common/SupportWidget';
import OfflineBanner from '@/components/common/OfflineBanner';
import { ConfirmProvider } from '@/components/common/ConfirmDialog';
import { FirstUseGuideProvider } from '@/components/common/FirstUseGuide';
import { AuthProvider } from '@/contexts/AuthContext';

// Hồ sơ ứng tuyển nay nằm trong từng tin tuyển dụng; đường dẫn cũ (thông báo, liên kết đã lưu) vẫn dùng được
function LegacyApplicationsRedirect() {
  const [params] = useSearchParams();
  const jobId = params.get('job_id');
  return <Navigate to={jobId ? `/employer/jobs/${jobId}?tab=applications` : '/employer/jobs'} replace />;
}

function AppRoutes() {
  const { loading } = useAuth();
  if (loading) return <LoadingSpinner fullScreen />;

  return (
    <Routes>
      {/* Public */}
      <Route element={<PublicLayout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/jobs" element={<JobsPage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/jobs/:id" element={<JobDetailPage />} />
        <Route path="/projects/:id" element={<ProjectJobDetailPage />} />
        {/* Diễn đàn: ai cũng đọc được diễn đàn chung; đăng bài cần đăng nhập */}
        <Route path="/forum" element={<ForumHomePage />} />
        <Route path="/forum/c/:slug" element={<ForumCategoryPage />} />
        <Route path="/forum/t/:id" element={<ForumThreadPage />} />
      </Route>

      {/* Auth */}
      {/* Hồ sơ cá nhân dùng chung (Nhà tuyển dụng / Admin; mọi tài khoản đã đăng nhập đều vào được) */}
      <Route element={<ProtectedRoute />}>
        <Route element={<PublicLayout />}>
          <Route path="/account" element={<AccountPage />} />
          <Route path="/forum/new" element={<ForumNewThreadPage />} />
          <Route path="/forum/messages" element={<ForumMessagesPage />} />
          <Route path="/forum/saved" element={<ForumSavedPage />} />
          <Route path="/forum/reports" element={<ForumReportsPage />} />
        </Route>
      </Route>

      <Route path="/login" element={<Navigate to="/?auth=login" replace />} />
      <Route path="/register" element={<Navigate to="/?auth=register" replace />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
      <Route path="/verify-email/:token" element={<VerifyEmailPage />} />
      <Route path="/interviewer-portal/:token" element={<InterviewerPortalPage />} />

      {/* Candidate */}
      <Route element={<ProtectedRoute allowedRoles={['CANDIDATE']} />}>
        <Route element={<CandidateLayout />}>
          <Route path="/candidate" element={<CandidateDashboard />} />
          <Route path="/candidate/profile" element={<ProfilePage />} />
          <Route path="/candidate/applications" element={<MyApplicationsPage />} />
          <Route path="/candidate/saved" element={<SavedJobsPage />} />
          <Route path="/candidate/workspaces" element={<MyWorkspacesPage />} />
          <Route path="/candidate/workspaces/:id" element={<WorkspacePage />} />
        </Route>
      </Route>

      {/* Employer */}
      <Route element={<ProtectedRoute allowedRoles={['EMPLOYER']} />}>
        <Route element={<EmployerLayout />}>
          <Route path="/employer" element={<EmployerDashboard />} />
          <Route path="/employer/company" element={<CompanyPage />} />
          <Route path="/employer/jobs" element={<ManageJobsPage />} />
          <Route path="/employer/candidates" element={<SearchCandidatesPage />} />
          <Route path="/employer/candidates/:id" element={<CandidateDetailPage />} />
          <Route path="/employer/jobs/:id" element={<EmployerJobDetailPage />} />
          <Route path="/employer/applications" element={<LegacyApplicationsRedirect />} />
        </Route>
      </Route>

      {/* Admin */}
      <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
        {/* Các trang chuyên biệt mở trên tab riêng (không kèm Header / Menu quản trị) */}
        <Route path="/admin/projects/interviewers" element={<ManageInterviewersPage />} />
        <Route path="/admin/projects/:projectId/jobs" element={<ProjectJobsPage />} />
        <Route path="/admin/projects/:projectId/jobs/new" element={<ProjectJobFormPage />} />
        <Route path="/admin/projects/:projectId/jobs/:jobId/edit" element={<ProjectJobFormPage />} />
        <Route path="/admin/projects/:projectId/applications/:appId/interview" element={<ScheduleInterviewPage />} />

        <Route element={<AdminLayout />}>
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/admin/users" element={<ManageUsersPage />} />
          <Route path="/admin/skills" element={<ManageSkillsPage />} />
          <Route path="/admin/jobs" element={<AdminManageJobsPage />} />
          <Route path="/admin/companies" element={<ManageCompaniesPage />} />
          <Route path="/admin/projects" element={<InternalProjectsPage />} />
          <Route path="/admin/projects/:projectId/evaluations" element={<ProjectEvaluationPage />} />
          <Route path="/admin/candidates" element={<SearchCandidatesPage />} />
          <Route path="/admin/candidates/:id" element={<CandidateDetailPage />} />
          <Route path="/admin/workspaces/:id" element={<WorkspacePage />} />
          <Route path="/admin/payments" element={<PaymentsPage />} />
          <Route path="/admin/stats" element={<StatsPage />} />
          <Route path="/admin/logs" element={<SystemLogsPage />} />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ConfirmProvider>
        <FirstUseGuideProvider>
          <AppRoutes />
        </FirstUseGuideProvider>
        <AuthModal />
        {/* Nút hỗ trợ nổi: có ở mọi trang (công khai, ứng viên, nhà tuyển dụng, admin), nằm dưới các hộp thoại */}
        <SupportWidget />
        <OfflineBanner />
      </ConfirmProvider>
    </AuthProvider>
  );
}
