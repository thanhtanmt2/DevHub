import { useState } from 'react';
import Icon from '@/components/common/Icon';

const LABEL_STYLES = {
  'Good Fit': {
    badge: 'bg-emerald-50 text-emerald-700 ring-emerald-300',
    accent: 'text-emerald-700',
    bar: 'bg-emerald-500',
    ring: 'border-emerald-200 bg-emerald-50/40',
  },
  'Potential Fit': {
    badge: 'bg-primary-50 text-primary-700 ring-primary-200',
    accent: 'text-primary-700',
    bar: 'bg-primary-500',
    ring: 'border-primary-200 bg-primary-50/40',
  },
  'No Fit': {
    badge: 'bg-amber-50 text-amber-700 ring-amber-200',
    accent: 'text-amber-700',
    bar: 'bg-amber-500',
    ring: 'border-amber-200 bg-amber-50/40',
  },
};

/**
 * Nút chuyển đổi song song giữa đề xuất bản cũ (Rule-based) và bản mới (AI/ML tự huấn luyện).
 */
export function AiModeSwitch({
  mode,
  onChange,
  size = 'md',
  ruleLabel = 'Theo hồ sơ',
  aiLabel = 'Đề xuất AI (ML)',
  className = '',
}) {
  const pad = size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-xs sm:text-sm';
  const iconCls = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';

  return (
    <div
      role="group"
      aria-label="Chế độ đề xuất"
      className={`inline-flex items-center rounded-xl bg-slate-100 p-1 gap-1 border border-slate-200/80 ${className}`}
    >
      <button
        type="button"
        onClick={() => onChange('rule')}
        className={`inline-flex items-center gap-1.5 rounded-lg font-semibold transition-all whitespace-nowrap ${pad} ${
          mode === 'rule'
            ? 'bg-white text-primary-700 shadow-sm ring-1 ring-primary-200'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        <Icon name="badge" className={iconCls} />
        {ruleLabel}
      </button>
      <button
        type="button"
        onClick={() => onChange('ai')}
        className={`inline-flex items-center gap-1.5 rounded-lg font-semibold transition-all whitespace-nowrap ${pad} ${
          mode === 'ai'
            ? 'bg-gradient-to-r from-primary-600 to-indigo-600 text-white shadow-sm'
            : 'text-slate-600 hover:text-primary-700'
        }`}
      >
        <Icon name="sparkles" className={iconCls} />
        {aiLabel}
      </button>
    </div>
  );
}

/**
 * Huy hiệu hiển thị % độ phù hợp và nhãn phân loại từ mô hình AI (ML).
 */
export function AiMatchBadge({ aiMatch, showLabel = true, className = '' }) {
  if (!aiMatch) return null;
  const style = LABEL_STYLES[aiMatch.label] || LABEL_STYLES['Potential Fit'];

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ring-1 ring-inset ${style.badge} ${className}`}
      title={`Mô hình ML tự huấn luyện đánh giá ${aiMatch.percent}% (${aiMatch.label})`}
    >
      <Icon name="sparkles" className="w-3.5 h-3.5 flex-shrink-0" />
      <span>AI {aiMatch.percent}%</span>
      {showLabel && (
        <span className="font-medium opacity-90">
          · {aiMatch.label_vi} ({aiMatch.label})
        </span>
      )}
    </span>
  );
}

/**
 * Khung phân tích chi tiết các đặc trưng & xác suất dự đoán của mô hình Học máy (ML).
 */
export function AiMatchAnalysisPanel({ aiMatch, defaultOpen = false, forceOpen = false }) {
  const [expanded, setExpanded] = useState(defaultOpen);

  if (!aiMatch) return null;

  const isOpen = forceOpen || expanded;
  const style = LABEL_STYLES[aiMatch.label] || LABEL_STYLES['Potential Fit'];
  const probs = aiMatch.probs || {};
  const metrics = aiMatch.metrics || {};
  const matchedSkills = aiMatch.matched_skills || [];
  const missingSkills = aiMatch.missing_skills || [];
  const reasons = aiMatch.reasons || [];

  const probItems = [
    { key: 'good', label: 'Good Fit (Rất phù hợp)', value: Math.round((probs.good_fit || 0) * 100), color: 'bg-emerald-500' },
    { key: 'potential', label: 'Potential Fit (Tiềm năng)', value: Math.round((probs.potential_fit || 0) * 100), color: 'bg-primary-500' },
    { key: 'no', label: 'No Fit (Ít phù hợp)', value: Math.round((probs.no_fit || 0) * 100), color: 'bg-amber-400' },
  ];

  return (
    <section className={`rounded-2xl border overflow-hidden transition-all ${style.ring}`}>
      {/* Header: có thể bấm thu gọn/mở rộng khi không ở forceOpen */}
      <div className="px-4 py-3.5 bg-white/80 backdrop-blur-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-primary-600 to-indigo-600 text-white flex items-center justify-center flex-shrink-0 shadow-sm">
            <Icon name="sparkles" className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-bold text-slate-900 text-sm sm:text-base">Phân tích độ phù hợp bằng AI (ML)</h3>
              <AiMatchBadge aiMatch={aiMatch} />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Mô hình Học máy tự huấn luyện (TF-IDF Word/Char + 14 đặc trưng IT · v{aiMatch.model_version || '1.0.0'})
            </p>
          </div>
        </div>

        {!forceOpen && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
          >
            {isOpen ? 'Thu gọn phân tích' : 'Xem phân tích AI'}
            <Icon name="chevronDown" className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>

      {isOpen && (
        <div className="p-4 sm:p-5 space-y-4 border-t border-slate-200/70 bg-white">
          {/* Điểm tổng & xác suất 3 lớp */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            <div className="md:col-span-4 flex items-center gap-3.5 rounded-xl bg-slate-50 border border-slate-200/80 p-3.5">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-primary-600 to-indigo-600 text-white flex flex-col items-center justify-center flex-shrink-0 shadow-sm">
                <span className="text-lg font-extrabold leading-none">{aiMatch.percent}%</span>
                <span className="text-[10px] opacity-85 mt-0.5">Match</span>
              </div>
              <div className="min-w-0">
                <p className="text-xs text-slate-500">Phân loại AI</p>
                <p className={`font-bold text-sm sm:text-base ${style.accent}`}>{aiMatch.label_vi}</p>
                <p className="text-xs text-slate-500">{aiMatch.label}</p>
              </div>
            </div>

            <div className="md:col-span-8 space-y-2 rounded-xl bg-slate-50 border border-slate-200/80 p-3.5">
              <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <Icon name="chart" className="w-3.5 h-3.5 text-primary-600" />
                Phân phối xác suất dự đoán (Softmax Predict Proba)
              </p>
              <div className="space-y-1.5">
                {probItems.map((p) => (
                  <div key={p.key} className="flex items-center gap-2.5 text-xs">
                    <span className="w-40 text-slate-600 truncate">{p.label}</span>
                    <div className="flex-1 h-2 rounded-full bg-slate-200 overflow-hidden">
                      <div className={`h-full rounded-full ${p.color}`} style={{ width: `${Math.min(100, p.value)}%` }} />
                    </div>
                    <span className="w-9 text-right font-semibold text-slate-800">{p.value}%</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 4 chỉ số đặc trưng chính */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200/80 p-3 bg-slate-50/60">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="inline-flex items-center gap-1"><Icon name="bolt" className="w-3.5 h-3.5 text-primary-600" />Tương đồng văn bản CV – JD</span>
                <span className="font-bold text-slate-900">{metrics.text_similarity ?? 0}%</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                TF-IDF Word: <strong>{metrics.cos_word ?? 0}</strong> · Char: <strong>{metrics.cos_char ?? 0}</strong>
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/80 p-3 bg-slate-50/60">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="inline-flex items-center gap-1"><Icon name="skills" className="w-3.5 h-3.5 text-primary-600" />Độ phủ kỹ năng yêu cầu</span>
                <span className="font-bold text-slate-900">{metrics.skill_coverage ?? 0}%</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Chỉ số Jaccard kỹ năng: <strong>{metrics.skill_jaccard ?? 0}%</strong>
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/80 p-3 bg-slate-50/60">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="inline-flex items-center gap-1"><Icon name="clock" className="w-3.5 h-3.5 text-primary-600" />Tương quan kinh nghiệm</span>
                <span className="font-bold text-slate-900">~{metrics.cv_years ?? 0} năm</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Hồ sơ ~<strong>{metrics.cv_years ?? 0}</strong> năm / Yêu cầu ~<strong>{metrics.jd_years ?? 0}</strong> năm
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/80 p-3 bg-slate-50/60">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="inline-flex items-center gap-1"><Icon name="badge" className="w-3.5 h-3.5 text-primary-600" />Định hướng chuyên môn</span>
                <span className={`font-bold ${metrics.same_family ? 'text-emerald-700' : 'text-slate-700'}`}>
                  {metrics.same_family ? 'Cùng nhóm ngành IT' : 'Khác nhóm ngành'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Tỉ lệ trùng từ khóa chuyên ngành: <strong>{metrics.token_overlap ?? 0}%</strong>
              </p>
            </div>
          </div>

          {/* Kỹ năng khớp & Kỹ năng cần bổ sung */}
          {(matchedSkills.length > 0 || missingSkills.length > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {matchedSkills.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-emerald-700 mb-1.5">Kỹ năng đáp ứng ({matchedSkills.length})</p>
                  <div className="flex flex-wrap gap-1.5">
                    {matchedSkills.map((sk) => (
                      <span key={sk} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200">
                        <Icon name="check" className="w-3 h-3" strokeWidth={2.5} />
                        {sk}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {missingSkills.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-amber-700 mb-1.5">Kỹ năng nên bổ sung ({missingSkills.length})</p>
                  <div className="flex flex-wrap gap-1.5">
                    {missingSkills.map((sk) => (
                      <span key={sk} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200">
                        <Icon name="info" className="w-3 h-3" />
                        {sk}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Nhận định tổng hợp */}
          {reasons.length > 0 && (
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-3">
              <p className="text-xs font-semibold text-slate-700 mb-1.5">Nhận định từ mô hình AI:</p>
              <ul className="space-y-1 text-xs text-slate-600">
                {reasons.map((r) => (
                  <li key={r} className="flex items-start gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-primary-500 mt-1.5 flex-shrink-0" />
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
