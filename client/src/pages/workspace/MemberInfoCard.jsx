import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import Avatar from '@/components/common/Avatar';
import Icon from '@/components/common/Icon';
import useEscapeKey from '@/hooks/useEscapeKey';

const ROLE_BADGE = {
  OWNER: ['Chủ dự án (Admin)', 'bg-amber-50 text-amber-700 border-amber-200'],
  LEAD: ['Lead', 'bg-primary-50 text-primary-700 border-primary-200'],
  MEMBER: ['Thành viên', 'bg-gray-50 text-gray-600 border-gray-200'],
};

const InfoRow = ({ icon, label, children }) => (
  <div className="flex items-start gap-2.5">
    <Icon name={icon} className="w-4 h-4 mt-0.5 text-gray-400 flex-shrink-0" />
    <dt className="text-gray-500 w-24 flex-shrink-0">{label}</dt>
    <dd className="text-gray-800 font-medium min-w-0 break-words">{children}</dd>
  </div>
);

const Stat = ({ label, value, alert }) => (
  <div className="py-3">
    <p className={`text-lg font-bold leading-tight ${alert ? 'text-red-600' : 'text-gray-900'}`}>{value}</p>
    <p className="text-xs text-gray-500 mt-0.5">{label}</p>
  </div>
);

// Thẻ thông tin một người trong Workspace, mở khi bấm vào ảnh đại diện hoặc tên ở tab Thành viên.
// person: { userId, name, avatar, title, role (OWNER | LEAD | MEMBER), position, joinedAt, email }
// stats: task của người này trong Workspace { open, done, overdue } (chủ dự án không có)
// onShowTasks: chuyển sang Board, lọc task của người này; profileLink: trang hồ sơ (chỉ Admin)
export default function MemberInfoCard({ person, stats, isMe, profileLink, onShowTasks, onClose }) {
  useEscapeKey(onClose);
  const navigate = useNavigate();
  const [roleLabel, roleClass] = ROLE_BADGE[person.role] || ROLE_BADGE.MEMBER;
  const openChat = () => { onClose(); navigate(`/forum/messages?with=${person.userId}`); };

  return createPortal(
    <div
      className="fixed inset-0 z-[80] bg-black/50 flex items-center justify-center p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="member-card-name"
    >
      <div className="relative w-full max-w-sm max-h-[calc(100vh-2rem)] overflow-y-auto bg-white rounded-2xl shadow-2xl animate-fade-in">
        <button type="button" onClick={onClose} aria-label="Đóng" className="absolute top-3 right-3 w-8 h-8 rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-700 flex items-center justify-center transition-colors">
          <Icon name="x" className="w-5 h-5" />
        </button>

        <div className="px-6 pt-7 pb-4 flex flex-col items-center text-center bg-gradient-to-b from-primary-50 to-white rounded-t-2xl">
          <Avatar name={person.name} src={person.avatar} size="xl" zoomable />
          <h3 id="member-card-name" className="mt-3 text-lg font-bold text-gray-900">
            {person.name}{isMe && <span className="text-sm font-medium text-primary-700"> (bạn)</span>}
          </h3>
          {person.title && <p className="text-sm text-gray-500">{person.title}</p>}
          <span className={`mt-2 text-xs font-medium px-2.5 py-0.5 rounded-full border ${roleClass}`}>{roleLabel}</span>
        </div>

        {(person.position || person.joinedAt || person.email) && (
          <dl className="px-6 py-4 space-y-2.5 text-sm border-t">
            {person.position && <InfoRow icon="briefcase" label="Vị trí">{person.position}</InfoRow>}
            {person.joinedAt && <InfoRow icon="calendar" label="Tham gia từ">{new Date(person.joinedAt).toLocaleDateString('vi-VN')}</InfoRow>}
            {person.email && <InfoRow icon="mail" label="Email">{person.email}</InfoRow>}
          </dl>
        )}

        {stats && (
          <div className="grid grid-cols-3 border-t divide-x text-center" aria-label="Task trong dự án">
            <Stat label="Chưa xong" value={stats.open} />
            <Stat label="Hoàn thành" value={stats.done} />
            <Stat label="Quá hạn" value={stats.overdue} alert={stats.overdue > 0} />
          </div>
        )}

        <div className="px-6 py-4 border-t flex flex-wrap gap-2 justify-center">
          {!isMe && person.userId && (
            <button type="button" onClick={openChat} className="btn-primary text-sm px-4 py-2 inline-flex items-center">
              <Icon name="chat" className="w-4 h-4 mr-1.5" />Nhắn tin
            </button>
          )}
          {onShowTasks && (
            <button type="button" onClick={() => { onShowTasks(); onClose(); }} className="btn-secondary text-sm px-4 py-2 inline-flex items-center">
              <Icon name="clipboard" className="w-4 h-4 mr-1.5" />Xem task trên Board
            </button>
          )}
          {profileLink && (
            <Link to={profileLink} target="_blank" rel="noopener noreferrer" className="btn-secondary text-sm px-4 py-2 inline-flex items-center">
              <Icon name="user" className="w-4 h-4 mr-1.5" />Hồ sơ
            </Link>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
