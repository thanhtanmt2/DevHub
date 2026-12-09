import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '@/components/common/Icon';
import { useConfirm } from '@/components/common/ConfirmDialog';
import { toLocalDateInput, toLocalTimeInput } from '@/utils/applicationStatus';
import {
  AVAILABILITY_SECTIONS,
  WEEKDAYS,
  OFFICE_HOURS,
  EVENING_HOURS,
  CELL_MIN,
  emptyAvailability,
  cellsForDate,
  hasOverride,
  dowOf,
  formatCells,
  summarizeWeekly,
  upcomingOverrides,
  cleanForSave,
  countOpenCells,
} from '@/utils/interviewAvailability';

const clone = (av) => {
  const base = emptyAvailability();
  if (!av) return base;
  return {
    weekly: { ...base.weekly, ...JSON.parse(JSON.stringify(av.weekly || {})) },
    dates: JSON.parse(JSON.stringify(av.dates || {})),
  };
};

const weekdayOf = (dateStr) => WEEKDAYS.find((d) => d.key === dowOf(dateStr));
const shortDate = (dateStr) => {
  const [, m, d] = dateStr.split('-');
  return `${weekdayOf(dateStr)?.short} ${d}/${m}`;
};

// Tóm tắt ngắn giờ rảnh (thẻ người phỏng vấn, trang đặt lịch, cổng người phỏng vấn)
export function AvailabilitySummary({ availability, className = '' }) {
  if (!availability) {
    return <p className={`text-xs text-slate-500 ${className}`}>Chưa đặt giờ rảnh · mọi khung giờ đều mở</p>;
  }
  const overrides = upcomingOverrides(availability);
  return (
    <div className={`text-xs text-slate-600 space-y-0.5 ${className}`}>
      {summarizeWeekly(availability).map((g) => (
        <p key={g.days}>
          <span className="font-semibold text-slate-700">{g.days}:</span>{' '}
          <span className={g.off ? 'text-slate-400' : ''}>{g.text}</span>
        </p>
      ))}
      {overrides.length > 0 && (
        <p className="text-primary-700">
          Chỉnh riêng: {overrides.slice(0, 3).map((o) => `${shortDate(o.date)} (${formatCells(o.cells)})`).join(' · ')}
          {overrides.length > 3 ? ` · +${overrides.length - 3} ngày` : ''}
        </p>
      )}
    </div>
  );
}

// Lưới ô 30 phút: bấm để bật/tắt, giữ chuột rồi kéo để tô nhiều ô
function CellGrid({ columns, onPaint }) {
  const dragValue = useRef(null);
  useEffect(() => {
    const stop = () => {
      dragValue.current = null;
    };
    window.addEventListener('mouseup', stop);
    return () => window.removeEventListener('mouseup', stop);
  }, []);

  return (
    <div className="select-none overflow-x-auto">
      <table className="w-full border-separate border-spacing-[3px] text-[11px]">
        <thead>
          <tr>
            <th className="w-12" />
            {columns.map((col) => (
              <th key={col.key} className="min-w-[44px] pb-1 font-semibold text-slate-700">
                {col.onHeaderClick ? (
                  <button
                    type="button"
                    onClick={col.onHeaderClick}
                    title={col.headerTitle}
                    className="w-full rounded-md px-1 py-1 hover:bg-slate-100"
                  >
                    {col.label}
                    {col.sub && <span className="block text-[10px] font-normal text-slate-400">{col.sub}</span>}
                  </button>
                ) : (
                  <>
                    {col.label}
                    {col.sub && <span className="block text-[10px] font-normal text-slate-400">{col.sub}</span>}
                  </>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {AVAILABILITY_SECTIONS.map((section) => (
            <Fragment key={section.label}>
              <tr>
                <td colSpan={columns.length + 1} className="pt-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {section.label}
                </td>
              </tr>
              {section.cells.map((cell) => (
                <tr key={cell}>
                  <td className={`pr-1 text-right tabular-nums ${cell.endsWith(':00') ? 'font-medium text-slate-600' : 'text-slate-400'}`}>
                    {cell}
                  </td>
                  {columns.map((col) => {
                    const on = col.cells.has(cell);
                    const mark = col.marks?.get(cell);
                    return (
                      <td key={col.key} className="p-0">
                        <button
                          type="button"
                          aria-pressed={on}
                          aria-label={`${col.label} ${cell}: ${on ? 'rảnh' : 'khóa'}`}
                          title={mark ? `${cell} · ${mark}` : `${col.label} ${cell} · ${on ? 'Rảnh' : 'Khóa'}`}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            dragValue.current = !on;
                            onPaint(col.key, cell, !on);
                          }}
                          onMouseEnter={() => {
                            if (dragValue.current !== null) onPaint(col.key, cell, dragValue.current);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onPaint(col.key, cell, !on);
                            }
                          }}
                          className={`block w-full h-6 rounded truncate px-1 text-[10px] font-semibold transition-colors ${
                            on ? 'bg-emerald-500 text-white hover:bg-emerald-600' : 'bg-slate-100 text-amber-700 hover:bg-slate-200'
                          } ${mark ? 'ring-2 ring-inset ring-amber-400' : ''}`}
                        >
                          {mark || ''}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const nextDays = (n) =>
  Array.from({ length: n }, (_, i) => toLocalDateInput(new Date(Date.now() + i * 86400000)));

// Hộp thoại đặt giờ rảnh: lịch mặc định theo tuần + chỉnh tay từng ngày.
// bookings: các ca đã xếp [{ start, duration, label }] để người dùng thấy khi đóng bớt giờ
export function AvailabilityModal({ open, onClose, ownerName, availability, onSave, saving = false, bookings = [] }) {
  const confirm = useConfirm();
  const [draft, setDraft] = useState(() => clone(availability));
  const [tab, setTab] = useState('WEEKLY');
  const [pickDate, setPickDate] = useState(() => toLocalDateInput(new Date()));

  // Mỗi lần mở lấy lại dữ liệu đã lưu (không ghi đè khi trang tự tải lại trong lúc đang chỉnh)
  useEffect(() => {
    if (open) {
      setDraft(clone(availability));
      setTab('WEEKLY');
      setPickDate(toLocalDateInput(new Date()));
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const bookingsByDate = useMemo(() => {
    const map = new Map();
    for (const b of bookings) {
      if (!b.start) continue;
      const date = toLocalDateInput(b.start);
      const startMin = new Date(b.start).getHours() * 60 + new Date(b.start).getMinutes();
      const list = map.get(date) || [];
      list.push({ ...b, time: toLocalTimeInput(b.start), startMin, endMin: startMin + (b.duration || 30) });
      map.set(date, list);
    }
    return map;
  }, [bookings]);

  if (!open) return null;

  const setWeekly = (dayKey, cells) =>
    setDraft((prev) => ({ ...prev, weekly: { ...prev.weekly, [dayKey]: [...new Set(cells)].sort() } }));

  const paintWeekly = (dayKey, cell, value) =>
    setDraft((prev) => {
      const cur = new Set(prev.weekly[dayKey] || []);
      if (cur.has(cell) === value) return prev;
      if (value) cur.add(cell);
      else cur.delete(cell);
      return { ...prev, weekly: { ...prev.weekly, [dayKey]: [...cur].sort() } };
    });

  const paintDate = (dateKey, cell, value) =>
    setDraft((prev) => {
      const cur = new Set(cellsForDate(prev, dateKey) || []);
      if (cur.has(cell) === value && hasOverride(prev, dateKey)) return prev;
      if (value) cur.add(cell);
      else cur.delete(cell);
      return { ...prev, dates: { ...prev.dates, [dateKey]: [...cur].sort() } };
    });

  const setDateCells = (dateKey, cells) =>
    setDraft((prev) => ({ ...prev, dates: { ...prev.dates, [dateKey]: cells } }));

  const resetDate = (dateKey) =>
    setDraft((prev) => {
      const dates = { ...prev.dates };
      delete dates[dateKey];
      return { ...prev, dates };
    });

  const weeklyColumns = WEEKDAYS.map((d) => {
    const cells = draft.weekly[d.key] || [];
    return {
      key: d.key,
      label: d.short,
      cells: new Set(cells),
      headerTitle: cells.length ? `Bấm để xoá toàn bộ giờ rảnh ${d.long}` : `Bấm để đặt giờ hành chính cho ${d.long}`,
      onHeaderClick: () => setWeekly(d.key, cells.length ? [] : OFFICE_HOURS),
    };
  });

  const dayBookings = bookingsByDate.get(pickDate) || [];
  const dayMarks = new Map();
  for (const b of dayBookings) {
    for (let m = Math.floor(b.startMin / CELL_MIN) * CELL_MIN; m < b.endMin; m += CELL_MIN) {
      const key = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      dayMarks.set(key, 'Ca PV');
    }
  }
  const dayCells = cellsForDate(draft, pickDate) || [];
  const dayCellSet = new Set(dayCells);
  const bookingsOutside = dayBookings.filter((b) => {
    for (let m = Math.floor(b.startMin / CELL_MIN) * CELL_MIN; m < b.endMin; m += CELL_MIN) {
      const key = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      if (!dayCellSet.has(key)) return true;
    }
    return false;
  });
  const dayIsOverride = hasOverride(draft, pickDate);
  const overrides = upcomingOverrides(draft);
  const openCells = countOpenCells(draft);

  const handleClearLimit = async () => {
    const ok = await confirm({
      title: 'Bỏ giới hạn giờ rảnh',
      message: `Mọi khung giờ sẽ mở lại cho ${ownerName || 'người phỏng vấn'}: Ban quản lý và ứng viên có thể xếp lịch vào bất kỳ giờ nào. Giờ rảnh đã đặt sẽ bị xoá.`,
      confirmText: 'Bỏ giới hạn',
      tone: 'danger',
    });
    if (ok) onSave(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="availability-title" className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 id="availability-title" className="text-base font-bold text-slate-900">
              Giờ rảnh nhận phỏng vấn{ownerName ? ` · ${ownerName}` : ''}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Tô các ô giờ có thể phỏng vấn (bấm từng ô, hoặc giữ chuột rồi kéo). Ngoài các giờ này, Ban quản lý và ứng viên sẽ không đặt được lịch.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Đóng">
            <Icon name="x" className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-2.5">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
            {[
              { id: 'WEEKLY', label: 'Lịch mặc định hằng tuần' },
              { id: 'DATE', label: `Chỉnh theo ngày${overrides.length ? ` (${overrides.length})` : ''}` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded-lg px-3 py-1.5 transition-all ${tab === t.id ? 'bg-white text-primary-700 shadow-sm' : 'text-slate-600 hover:text-slate-800'}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-emerald-500" />Rảnh</span>
            <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-slate-200" />Khóa</span>
            <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-white ring-2 ring-inset ring-amber-400" />Đã có ca PV</span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === 'WEEKLY' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => ['1', '2', '3', '4', '5'].forEach((k) => setWeekly(k, OFFICE_HOURS))}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-primary-300 hover:bg-primary-50"
                >
                  Giờ hành chính T2–T6
                </button>
                <button
                  type="button"
                  onClick={() => ['1', '2', '3', '4', '5'].forEach((k) => setWeekly(k, [...(draft.weekly[k] || []), ...EVENING_HOURS]))}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-primary-300 hover:bg-primary-50"
                >
                  Thêm buổi tối T2–T6 (19:00–21:00)
                </button>
                <button
                  type="button"
                  disabled={!(draft.weekly['1'] || []).length}
                  onClick={() => ['2', '3', '4', '5'].forEach((k) => setWeekly(k, draft.weekly['1'] || []))}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-primary-300 hover:bg-primary-50 disabled:opacity-40"
                >
                  Chép giờ T2 sang T3–T6
                </button>
                <button
                  type="button"
                  onClick={() => WEEKDAYS.forEach((d) => setWeekly(d.key, []))}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                >
                  Xoá hết
                </button>
              </div>
              <p className="text-[11px] text-slate-400">Bấm vào tên thứ để đặt nhanh giờ hành chính hoặc xoá cả ngày.</p>
              <CellGrid columns={weeklyColumns} onPaint={paintWeekly} />
            </div>
          ) : (
            <div className="grid gap-5 md:grid-cols-2">
              <div className="space-y-4">
                <div className="space-y-2">
                  <p className="text-xs font-bold text-slate-700">Chọn ngày cần chỉnh</p>
                  <div className="flex flex-wrap gap-1.5">
                    {nextDays(14).map((d) => {
                      const cells = cellsForDate(draft, d) || [];
                      const edited = hasOverride(draft, d);
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setPickDate(d)}
                          title={`${formatCells(cells)}${edited ? ' · đã chỉnh riêng' : ''}`}
                          className={`relative rounded-lg border px-2.5 py-1 text-xs font-semibold transition-all ${
                            pickDate === d
                              ? 'border-primary-600 bg-primary-600 text-white shadow-sm'
                              : cells.length
                              ? 'border-slate-200 bg-white text-slate-700 hover:border-primary-300'
                              : 'border-slate-200 bg-slate-50 text-slate-400 hover:border-primary-300'
                          }`}
                        >
                          {shortDate(d)}
                          {edited && <span className={`absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full ring-2 ring-white ${pickDate === d ? 'bg-amber-300' : 'bg-amber-500'}`} />}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="date"
                    min={toLocalDateInput(new Date())}
                    value={pickDate}
                    onChange={(e) => e.target.value && setPickDate(e.target.value)}
                    className="input-field !w-auto !py-1.5 text-xs"
                  />
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 space-y-2">
                  <p>
                    <span className="font-semibold text-slate-800">{weekdayOf(pickDate)?.long}, {new Date(`${pickDate}T00:00:00`).toLocaleDateString('vi-VN')}</span>
                    {' · '}
                    {dayIsOverride ? (
                      <span className="font-semibold text-amber-700">đã chỉnh riêng</span>
                    ) : (
                      <span>đang theo lịch mặc định {weekdayOf(pickDate)?.long}</span>
                    )}
                  </p>
                  <p>Giờ rảnh: <strong className="text-slate-800">{formatCells(dayCells)}</strong></p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setDateCells(pickDate, [])}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:border-red-200 hover:text-red-600"
                    >
                      Nghỉ cả ngày
                    </button>
                    {dayIsOverride && (
                      <button
                        type="button"
                        onClick={() => resetDate(pickDate)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:border-primary-300 hover:text-primary-700"
                      >
                        Dùng lại lịch mặc định
                      </button>
                    )}
                  </div>
                </div>

                {dayBookings.length > 0 && (
                  <div className={`rounded-xl border p-3 text-xs space-y-1 ${bookingsOutside.length ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-600'}`}>
                    <p className="font-semibold">Ca phỏng vấn đã xếp trong ngày</p>
                    {dayBookings.map((b, i) => (
                      <p key={i}>{b.time} · {b.label}</p>
                    ))}
                    {bookingsOutside.length > 0 && (
                      <p className="pt-1">Có ca nằm ngoài giờ rảnh vừa chỉnh. Ca đó vẫn giữ nguyên lịch; nếu cần đổi giờ, hãy báo Ban quản lý dự án.</p>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-slate-700">Các ngày đã chỉnh riêng</p>
                  {overrides.length === 0 ? (
                    <p className="text-xs text-slate-400">Chưa có ngày nào. Chọn một ngày rồi tô lại các ô ở bên phải.</p>
                  ) : (
                    <ul className="space-y-1">
                      {overrides.map((o) => (
                        <li key={o.date} className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${pickDate === o.date ? 'border-primary-300 bg-primary-50/60' : 'border-slate-200'}`}>
                          <button type="button" onClick={() => setPickDate(o.date)} className="min-w-0 text-left">
                            <span className="font-semibold text-slate-800">{shortDate(o.date)}</span>
                            <span className="text-slate-500"> · {formatCells(o.cells)}</span>
                          </button>
                          <button type="button" onClick={() => resetDate(o.date)} className="flex-shrink-0 font-semibold text-slate-400 hover:text-red-600">
                            Bỏ
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <CellGrid
                columns={[{ key: pickDate, label: shortDate(pickDate), cells: dayCellSet, marks: dayMarks }]}
                onPaint={paintDate}
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-5 py-3">
          <div>
            {availability && (
              <button type="button" onClick={handleClearLimit} disabled={saving} className="text-xs font-medium text-slate-500 hover:text-red-600 hover:underline">
                Bỏ giới hạn giờ rảnh (mở mọi giờ)
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {openCells === 0 && (
              <span className="text-xs font-medium text-amber-700">Chưa tô ô nào: sẽ không xếp được lịch phỏng vấn</span>
            )}
            <button type="button" onClick={onClose} className="btn-secondary !py-2 text-sm">
              Hủy
            </button>
            <button type="button" disabled={saving} onClick={() => onSave(cleanForSave(draft))} className="btn-primary !py-2 text-sm disabled:opacity-60">
              {saving ? 'Đang lưu...' : 'Lưu giờ rảnh'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
