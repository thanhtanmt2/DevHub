import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, Outlet, NavLink, useLocation } from 'react-router-dom';
import Navbar from '@/components/common/Navbar';
import Icon from '@/components/common/Icon';
import Avatar from '@/components/common/Avatar';
import { useAuth } from '@/contexts/AuthContext';

const STORAGE_KEY = 'devhub.sidebar'; // nhớ lựa chọn đóng / mở menu bên trên trình duyệt

const readOpen = () => {
  try { return localStorage.getItem(STORAGE_KEY) !== 'closed'; } catch { return true; }
};

// Khung chung cho các khu vực Admin / Ứng viên / Nhà tuyển dụng:
// Navbar trên cùng (rộng hết màn hình) + menu bên trái đóng/mở được + nội dung chiếm phần còn lại.
// Trên điện thoại và máy tính bảng, menu chuyển thành thanh cuộn ngang.
export default function DashboardShell({ title, items }) {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const mobileRef = useRef(null);
  const asideRef = useRef(null);
  const sideRef = useRef(null);
  const [moreRight, setMoreRight] = useState(false);
  const [open, setOpen] = useState(readOpen);
  const name = user?.full_name || user?.email || '';

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, open ? 'open' : 'closed'); } catch { /* trình duyệt chặn lưu thì bỏ qua */ }
  }, [open]);

  // Mỗi mục menu cao 40px; nếu danh sách cao hơn chỗ trống thì thu nhỏ dần (tối đa 2 bậc), còn thiếu nữa mới cho cuộn
  useLayoutEffect(() => {
    const aside = asideRef.current;
    const nav = sideRef.current;
    if (!aside || !nav) return undefined;
    const fit = () => {
      let level = 0;
      aside.dataset.density = '0';
      while (level < 2 && nav.scrollHeight > nav.clientHeight + 1) {
        level += 1;
        aside.dataset.density = String(level);
      }
    };
    fit();
    document.fonts?.ready.then(fit);
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [items]);

  // Điện thoại: đưa mục đang chọn vào giữa và hiện bóng mờ khi còn mục bị che bên phải.
  // Máy tính: nếu danh sách mục cao hơn màn hình thì cuộn tới mục đang chọn.
  useEffect(() => {
    sideRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
    const nav = mobileRef.current;
    if (!nav) return undefined;
    const update = () => setMoreRight(nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2);
    const active = nav.querySelector('[aria-current="page"]');
    if (active && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
    update();
    nav.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      nav.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [pathname]);

  // Nút đóng / mở menu: nằm trên thẻ tên khi menu đang mở, nằm góc trái phần nội dung khi menu đã đóng
  const toggle = (label, className) => (
    <button
      type="button"
      onClick={() => setOpen((v) => !v)}
      aria-expanded={open}
      aria-controls="dashboard-sidebar"
      aria-label={label}
      title={label}
      className={`flex-shrink-0 w-9 h-9 flex items-center justify-center rounded-xl transition-colors focus:outline-none focus-visible:ring-2 ${className}`}
    >
      <Icon name="panelLeft" className="w-5 h-5" />
    </button>
  );

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar wide />
      <div className="flex flex-col lg:flex-row flex-1 w-full">
        {/* ───────── Menu bên (máy tính) ───────── */}
        <aside
          ref={asideRef}
          id="dashboard-sidebar"
          aria-label={title}
          className={`side-panel hidden lg:block flex-shrink-0 self-start sticky top-[73px] h-[calc(100vh-73px)] overflow-hidden bg-white transition-[width,visibility] duration-300 ${open ? 'w-72 visible border-r border-gray-200' : 'w-0 invisible'}`}
        >
          <div className="w-72 h-full flex flex-col">
            <div className="px-3 pt-[var(--side-top)] pb-2">
              <div className="flex items-center gap-2.5 rounded-2xl bg-brand-gradient text-white p-[var(--side-card)] shadow-soft">
                <Avatar name={name} src={user?.avatar_url} size="lg" className="flex-shrink-0 ring-2 ring-white/60 !w-[var(--side-avatar)] !h-[var(--side-avatar)]" />
                <div className="min-w-0 flex-1">
                  <p className="text-base font-bold leading-snug break-words line-clamp-[var(--side-name-lines)]" title={name}>{name}</p>
                  <p className="text-[13px] font-medium text-white/90">{title}</p>
                </div>
                {toggle('Đóng menu bên', 'self-start text-white/90 hover:bg-white/20 hover:text-white focus-visible:ring-white')}
              </div>
            </div>

            <nav ref={sideRef} className="flex-1 overflow-y-auto overscroll-contain px-3 pb-2">
              {items.map((item, i) => (
                <div key={item.to}>
                  {item.group && item.group !== items[i - 1]?.group && (
                    <p className="px-3 pt-[var(--side-group)] pb-0.5 text-[length:var(--side-label)] leading-snug font-bold uppercase tracking-wider text-slate-400">{item.group}</p>
                  )}
                  <NavLink
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      `group flex items-center gap-3 mb-[var(--side-gap)] px-3 py-[var(--side-item)] rounded-xl text-[length:var(--side-text)] font-medium transition-[color,background-color,box-shadow] ${
                        isActive
                          ? 'bg-primary-600 text-white font-semibold shadow-md shadow-primary-500/30'
                          : 'text-slate-600 hover:bg-primary-50 hover:text-primary-700'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span className={`w-[var(--side-icon)] h-[var(--side-icon)] rounded-lg flex items-center justify-center flex-shrink-0 transition-colors ${isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500 group-hover:bg-white group-hover:text-primary-700'}`}>
                          <Icon name={item.icon} className="w-[18px] h-[18px]" />
                        </span>
                        <span className="min-w-0 flex-1 leading-snug">{item.label}</span>
                        {isActive && <Icon name="chevronRight" className="w-4 h-4 flex-shrink-0" />}
                      </>
                    )}
                  </NavLink>
                </div>
              ))}
            </nav>

            <div className="border-t border-gray-100 p-2">
              <Link to="/" className="flex items-center justify-center gap-2 py-1.5 rounded-xl text-sm font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900">
                <Icon name="home" className="w-[18px] h-[18px]" />Về trang chủ
              </Link>
            </div>
          </div>
        </aside>

        {/* ───────── Menu ngang (điện thoại, máy tính bảng) ───────── */}
        <div className="lg:hidden px-4 sm:px-6 pt-4 min-w-0">
          <div className="relative bg-white rounded-2xl border border-gray-200 shadow-soft p-2">
            <nav ref={mobileRef} aria-label={title} className="relative flex gap-1 overflow-x-auto">
              {items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium whitespace-nowrap flex-shrink-0 ${isActive ? 'bg-primary-600 text-white font-semibold' : 'text-slate-600 hover:bg-slate-100'}`}
                >
                  <Icon name={item.icon} className="w-4 h-4" />{item.label}
                </NavLink>
              ))}
            </nav>
            {moreRight && (
              <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-12 rounded-r-2xl bg-gradient-to-l from-white via-white/80 to-transparent" />
            )}
          </div>
        </div>

        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6">
          {!open && (
            <div className="hidden lg:flex sticky top-[73px] z-20 items-center h-14 -mx-8 -mt-6 mb-5 px-4 border-b border-gray-200 bg-slate-50">
              {toggle('Mở menu bên', 'text-slate-700 hover:bg-slate-200/70 focus-visible:ring-primary-500')}
            </div>
          )}
          <div className="mx-auto w-full max-w-[1760px] animate-fade-in"><Outlet /></div>
        </main>
      </div>
    </div>
  );
}
