import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { useAuth } from '@/contexts/AuthContext';
import { candidateApi } from '@/api/candidateApi';
import { companyApi } from '@/api/companyApi';
import Icon, { IconBadge } from '@/components/common/Icon';
import useEscapeKey from '@/hooks/useEscapeKey';
import { isGuideSkipped, loadGuide, saveGuide, skipGuide } from '@/utils/guideState';

// Hướng dẫn ngắn cho lần dùng đầu tiên, mỗi vai trò một danh sách bước.
//  - Hộp danh sách bước: tự mở sau khi đăng nhập nếu tài khoản còn trống (ứng viên chưa có gì trong hồ sơ, nhà tuyển dụng
//    chưa có hồ sơ doanh nghiệp) và chưa chọn bỏ qua. Mọi vai trò mở lại được từ menu tài khoản: const openGuide = useGuide();
//  - Bấm vào một bước: mở trang của bước đó, kèm khung nhỏ ở góc chỉ việc cần làm và nút sang bước tiếp theo.
//    Khung không che thao tác trên trang, tải lại trang vẫn còn, cho tới khi làm hết các bước hoặc bấm đóng.
// desc: giới thiệu bước trong danh sách; tip: việc cần làm khi đã ở trang đó
const GUIDES = {
  CANDIDATE: {
    start: 'Tạo hồ sơ ngay',
    steps: [
      { icon: 'user', title: 'Tạo hồ sơ năng lực', to: '/candidate/profile', desc: 'Thêm kỹ năng, kinh nghiệm hoặc tải CV lên để AI điền giúp.', tip: 'Mở mục Kỹ năng và Kinh nghiệm để thêm. Có sẵn CV thì tải lên ở Quản lý CV, rồi bấm Nhập từ CV.' },
      { icon: 'search', title: 'Tìm việc và ứng tuyển', to: '/jobs', desc: 'Tin nào hợp với hồ sơ sẽ có điểm phù hợp cao hơn.', tip: 'Mở một tin để xem chi tiết, thấy hợp thì bấm Ứng tuyển ngay. Dự án thời vụ nằm ở menu trên cùng.' },
      { icon: 'calendar', title: 'Theo dõi và chọn giờ phỏng vấn', to: '/candidate/applications', desc: 'Kết quả và lời mời phỏng vấn nằm ở Hồ sơ ứng tuyển.', tip: 'Đơn đã nộp hiện ở đây. Khi được mời phỏng vấn, bạn chọn giờ ngay trong đơn đó.' },
      { icon: 'workspace', title: 'Làm dự án', to: '/candidate/workspaces', desc: 'Được nhận vào dự án thời vụ thì nhận và nộp công việc ở đây.', tip: 'Dự án nhận bạn sẽ hiện ở đây. Mở dự án để xem việc được giao và nộp sản phẩm.' },
    ],
  },
  EMPLOYER: {
    start: 'Điền hồ sơ ngay',
    steps: [
      { icon: 'building', title: 'Điền hồ sơ doanh nghiệp', to: '/employer/company', desc: 'Quản trị viên xác thực xong thì bạn đăng tin được.', tip: 'Điền thông tin rồi bấm Lưu Hồ Sơ Doanh Nghiệp. Sau đó chờ quản trị viên xác thực.' },
      { icon: 'briefcase', title: 'Đăng tin và xem hồ sơ ứng tuyển', to: '/employer/jobs', desc: 'Tin hiển thị với ứng viên sau khi được duyệt.', tip: 'Bấm + Đăng tin mới, chưa được xác thực thì lưu nháp trước. Hồ sơ ứng tuyển nằm trong từng tin.' },
      { icon: 'users', title: 'Chủ động tìm ứng viên', to: '/employer/candidates', desc: 'Lọc theo kỹ năng và điểm năng lực.', tip: 'Lọc theo kỹ năng, rồi mở hồ sơ để xem chi tiết.' },
    ],
  },
  ADMIN: {
    start: 'Duyệt doanh nghiệp',
    steps: [
      { icon: 'verified', title: 'Xác thực doanh nghiệp', to: '/admin/companies', desc: 'Doanh nghiệp được xác thực mới đăng tin được.', tip: 'Mở từng doanh nghiệp để xem thông tin, rồi xác thực hoặc từ chối.' },
      { icon: 'clipboard', title: 'Duyệt tin tuyển dụng', to: '/admin/jobs', desc: 'Tin hiển thị với ứng viên sau khi bạn duyệt.', tip: 'Đọc nội dung tin đang chờ, rồi duyệt hoặc từ chối.' },
      { icon: 'folder', title: 'Tạo dự án và tuyển thành viên', to: '/admin/projects', desc: 'Thêm vị trí, đặt lịch phỏng vấn, rồi giao việc trong Workspace.', tip: 'Bấm + Tạo dự án mới, thêm vị trí cần tuyển. Người đạt phỏng vấn thì duyệt vào Workspace để giao việc.' },
      { icon: 'card', title: 'Thanh toán', to: '/admin/payments', desc: 'Đóng dự án, chấm điểm thành viên rồi ghi nhận thù lao.', tip: 'Dự án đã đóng và chấm điểm xong thì ghi nhận thù lao ở đây.' },
    ],
  },
};

const isEmptyProfile = (p) => !!p && !p.professional_title && !p.introduction && !p.Skills?.length && !p.Experiences?.length;

const GuideContext = createContext(() => {});
export const useGuide = () => useContext(GuideContext);

export function FirstUseGuideProvider({ children }) {
  const { user, authModal, isAdmin, isEmployer, isCandidate } = useAuth();
  const navigate = useNavigate();
  const [list, setList] = useState(null); // hộp danh sách bước: null đóng | 'auto' tự mở lần đầu | 'manual' mở từ menu
  const [step, setStep] = useState(null); // bước đang làm (khung nhỏ ở góc)
  const role = isAdmin() ? 'ADMIN' : isEmployer() ? 'EMPLOYER' : isCandidate() ? 'CANDIDATE' : null;
  const steps = GUIDES[role]?.steps;
  const userId = user?.id;
  const unseen = !!userId && loadGuide(userId) === null && !isGuideSkipped(userId);

  const { data: profileRes } = useQuery({
    queryKey: ['candidate-profile'],
    queryFn: () => candidateApi.getProfile(),
    enabled: unseen && role === 'CANDIDATE',
  });
  const { data: companyRes } = useQuery({
    queryKey: ['my-company'],
    queryFn: () => companyApi.getMyCompany(),
    enabled: unseen && role === 'EMPLOYER',
  });
  const isNew = role === 'CANDIDATE'
    ? isEmptyProfile(profileRes?.data?.data)
    : role === 'EMPLOYER' && !!companyRes && !companyRes.data?.data;

  // Đổi tài khoản, đăng xuất hoặc tải lại trang: đóng danh sách, mở lại đúng bước đang làm dở (nếu có)
  useEffect(() => {
    setList(null);
    const saved = userId ? loadGuide(userId) : null;
    setStep(saved !== null && steps?.[saved] ? Number(saved) : null);
  }, [userId, steps]);
  useEffect(() => {
    if (isNew && unseen && !authModal.isOpen) setList((m) => m || 'auto');
  }, [isNew, unseen, authModal.isOpen]);

  const openList = useCallback(() => setList('manual'), []);
  const goTo = (i) => { saveGuide(userId, i); setList(null); setStep(i); navigate(steps[i].to); };
  const finish = () => { saveGuide(userId, 'done'); setList(null); setStep(null); };
  const skip = () => { skipGuide(userId); finish(); toast.success('Đã bỏ qua. Xem lại trong menu tài khoản'); };
  const complete = () => { finish(); toast.success('Bạn đã xem hết hướng dẫn'); };

  return (
    <GuideContext.Provider value={openList}>
      {children}
      {steps && list && createPortal(
        <StepList guide={GUIDES[role]} name={user.full_name} isFirst={list === 'auto'} step={step} onPick={goTo} onClose={() => (step === null ? finish() : setList(null))} onSkip={skip} />,
        document.body
      )}
      {steps?.[step] && !list && createPortal(
        <StepCard steps={steps} step={step} onGo={goTo} onList={openList} onClose={finish} onComplete={complete} />,
        document.body
      )}
    </GuideContext.Provider>
  );
}

// Hộp danh sách bước
function StepList({ guide, name, isFirst, step, onPick, onClose, onSkip }) {
  const mainRef = useRef(null);
  useEffect(() => { mainRef.current?.focus(); }, []);
  useEscapeKey(onClose);
  const current = step ?? 0;

  return (
    <div
      className="fixed inset-0 z-[150] bg-slate-900/50 flex items-center justify-center p-4 animate-fade-in"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="guide-title"
        className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[calc(100dvh-2rem)] flex flex-col animate-slide-up"
      >
        <div className="flex items-start gap-3 px-5 pt-5 sm:px-6 sm:pt-6">
          <div className="min-w-0 flex-1">
            <h2 id="guide-title" className="text-lg font-bold text-slate-900 break-words">
              {isFirst ? `Chào mừng ${name || 'bạn'} đến với DevHub` : 'Hướng dẫn sử dụng'}
            </h2>
            <p className="mt-1 text-sm text-slate-500">Bấm vào một bước, DevHub mở đúng trang và chỉ bạn làm.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng" className="p-1.5 -mr-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
            <Icon name="x" />
          </button>
        </div>

        <ol className="px-3 sm:px-4 py-3 overflow-y-auto">
          {guide.steps.map((s, i) => {
            const passed = step !== null && i < step;
            return (
              <li key={s.title}>
                <button
                  type="button"
                  onClick={() => onPick(i)}
                  aria-current={step === i ? 'step' : undefined}
                  className={`group w-full flex items-center gap-3 p-2.5 rounded-xl text-left hover:bg-primary-50 transition-colors ${step === i ? 'bg-primary-50' : ''}`}
                >
                  <IconBadge name={passed ? 'check' : s.icon} tone={passed ? 'green' : 'blue'} shape="square" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-slate-900">{i + 1}. {s.title}</span>
                    <span className="block mt-0.5 text-sm text-slate-500">{s.desc}</span>
                  </span>
                  <Icon name="chevronRight" className="w-4 h-4 text-slate-300 group-hover:text-primary-600 flex-shrink-0" />
                </button>
              </li>
            );
          })}
        </ol>

        <div className="px-5 py-4 sm:px-6 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          {isFirst && (
            <button type="button" onClick={onSkip} className="text-sm font-medium text-slate-500 hover:text-slate-800 hover:underline">Bỏ qua, không hiện lại</button>
          )}
          <div className="flex gap-3 ml-auto">
            <button type="button" onClick={onClose} className="btn-secondary text-sm whitespace-nowrap">{isFirst ? 'Để sau' : 'Đóng'}</button>
            <button ref={mainRef} type="button" onClick={() => onPick(current)} className="btn-primary text-sm whitespace-nowrap">
              {isFirst ? guide.start : step === null ? 'Bắt đầu từ bước 1' : `Tiếp tục bước ${step + 1}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Khung nhỏ đi theo người dùng, nằm cạnh nút hỗ trợ và dưới mọi hộp thoại của trang (z thấp hơn)
function StepCard({ steps, step, onGo, onList, onClose, onComplete }) {
  const { pathname } = useLocation();
  const s = steps[step];
  const last = step === steps.length - 1;
  const away = !pathname.startsWith(s.to); // người dùng đã sang trang khác: cho đường quay lại

  // Chừa chỗ dưới trang để nút ở cuối form (vd. Lưu) cuộn lên được khỏi khung này
  const cardRef = useRef(null);
  useEffect(() => {
    document.body.style.paddingBottom = `${cardRef.current.offsetHeight + 40}px`;
    return () => { document.body.style.paddingBottom = ''; };
  }, [step, away]);

  return (
    <section
      ref={cardRef}
      aria-label="Hướng dẫn từng bước"
      className="fixed z-[35] bottom-5 left-3 right-[5.5rem] sm:bottom-6 sm:left-auto sm:right-28 sm:w-96 bg-white rounded-2xl border border-primary-200 shadow-xl p-4 animate-slide-up"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1" aria-live="polite">
          <p className="text-xs font-semibold text-primary-700">Bước {step + 1}/{steps.length}</p>
          <h2 className="mt-0.5 text-sm font-bold text-slate-900">{s.title}</h2>
          <p className="mt-1 text-sm text-slate-600">{s.tip}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Đóng hướng dẫn" className="p-1 -mr-1 -mt-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
          <Icon name="x" className="w-4 h-4" />
        </button>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {away
          ? <button type="button" onClick={() => onGo(step)} className="text-sm font-semibold text-primary-700 hover:underline">Về trang của bước này</button>
          : <button type="button" onClick={onList} className="text-sm font-semibold text-primary-700 hover:underline">Xem các bước</button>}
        <button type="button" onClick={() => (last ? onComplete() : onGo(step + 1))} className="btn-primary text-sm ml-auto">
          {last ? 'Hoàn thành' : 'Bước tiếp theo'}
        </button>
      </div>
    </section>
  );
}
