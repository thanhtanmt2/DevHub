import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { taskApi } from '@/api/taskApi';
import Icon from '@/components/common/Icon';
import useEscapeKey from '@/hooks/useEscapeKey';
import { formatFileSize } from '@/utils/fileHelper';

const ACCEPTED_DOC_EXTS = ['.pdf', '.docx', '.txt', '.md', '.csv', '.json', '.png', '.jpg', '.jpeg', '.webp'];
const ACCEPT_ATTR = ACCEPTED_DOC_EXTS.join(',');
const MAX_DOC_BYTES = 10 * 1024 * 1024;

const SUGGEST_CHIPS = [
  'Gợi ý các bước công việc tiếp theo cần thực hiện',
  'Phân chia công việc theo vị trí & kỹ năng từng thành viên',
  'Bổ sung các task kiểm thử (Testing), rà soát lỗi & nghiệm thu',
  'Lập danh sách công việc khởi tạo kiến trúc, API & giao diện',
];

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function TaskPreviewCard({
  item,
  index,
  members,
  workload,
  priorityMeta,
  labelColors,
  memberRoleLabels,
  onChange,
}) {
  const [subInput, setSubInput] = useState('');
  const pm = priorityMeta[item.priority] || priorityMeta.MEDIUM;
  const allLabels = Object.keys(labelColors);
  const memberMap = new Map(members.map((m) => [m.id, m]));
  const assignedNames = item.assignee_ids
    .map((id) => memberMap.get(id)?.CandidateProfile?.User?.full_name)
    .filter(Boolean);

  const addSub = () => {
    const v = subInput.trim();
    if (!v) return;
    onChange({ sub_tasks: [...item.sub_tasks, v.slice(0, 255)] });
    setSubInput('');
  };

  const missingTitle = item.checked && !item.title.trim();

  return (
    <div
      className={`rounded-xl border transition-all ${
        item.checked ? 'border-primary-200 bg-white shadow-sm' : 'border-gray-200 bg-gray-50/70 opacity-70'
      }`}
    >
      <div className="p-3.5 space-y-2.5">
        {/* Dòng đầu: checkbox + tiêu đề + ưu tiên + hạn */}
        <div className="flex items-start gap-2.5">
          <input
            type="checkbox"
            checked={item.checked}
            onChange={() => onChange({ checked: !item.checked })}
            aria-label={`Chọn task ${index + 1}`}
            className="mt-2 w-4 h-4 rounded accent-primary-600 cursor-pointer flex-shrink-0"
          />
          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                className={`input-field !py-1.5 text-sm font-semibold flex-1 ${
                  missingTitle ? 'border-red-400 focus:ring-red-300' : ''
                }`}
                maxLength={255}
                placeholder="Tiêu đề task..."
                value={item.title}
                onChange={(e) => onChange({ title: e.target.value })}
              />
              <div className="flex items-center gap-2 flex-shrink-0">
                <select
                  className={`input-field !py-1.5 !w-auto text-xs font-semibold ${pm.color}`}
                  value={item.priority}
                  onChange={(e) => onChange({ priority: e.target.value })}
                  aria-label="Độ ưu tiên"
                >
                  {Object.entries(priorityMeta).map(([k, v]) => (
                    <option key={k} value={k}>{v.label}</option>
                  ))}
                </select>
                <input
                  type="date"
                  className="input-field !py-1.5 !w-auto text-xs"
                  min={todayStr()}
                  value={item.deadline}
                  onChange={(e) => onChange({ deadline: e.target.value, deadline_expired: false })}
                  aria-label="Deadline"
                />
              </div>
            </div>

            {/* Cảnh báo trùng / lý do AI */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {item.duplicate_of && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-medium">
                  <Icon name="alert" className="w-3.5 h-3.5" />
                  Có thể trùng: &ldquo;{item.duplicate_of}&rdquo;
                </span>
              )}
              {item.deadline_expired && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-700">
                  Hạn trong tài liệu đã qua nên được để trống
                </span>
              )}
            </div>

            {item.reason && (
              <p className="text-xs text-gray-500 flex items-start gap-1.5">
                <Icon name="sparkles" className="w-3.5 h-3.5 text-primary-600 mt-0.5 flex-shrink-0" />
                <span>{item.reason}</span>
              </p>
            )}

            {/* Tóm tắt nhanh + nút mở rộng */}
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {item.labels.map((l) => (
                <span key={l} className={`text-[0.6875rem] px-2 py-0.5 rounded-full font-medium ${labelColors[l] || 'bg-gray-100 text-gray-600'}`}>
                  {l}
                </span>
              ))}
              {assignedNames.length > 0 && (
                <span className="text-[0.6875rem] px-2 py-0.5 rounded-full bg-primary-50 text-primary-700 font-medium">
                  <Icon name="user" className="w-3 h-3 mr-1" />
                  {assignedNames.join(', ')}
                </span>
              )}
              {item.sub_tasks.length > 0 && (
                <span className="text-[0.6875rem] px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 font-medium">
                  {item.sub_tasks.length} subtask
                </span>
              )}
              <button
                type="button"
                onClick={() => onChange({ expanded: !item.expanded })}
                className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:underline"
              >
                {item.expanded ? 'Thu gọn' : 'Chi tiết & Chỉnh sửa'}
                <Icon name="chevronDown" className={`w-3.5 h-3.5 transition-transform ${item.expanded ? 'rotate-180' : ''}`} />
              </button>
            </div>
          </div>
        </div>

        {/* Chi tiết mở rộng */}
        {item.expanded && (
          <div className="pt-3 mt-2 border-t border-gray-100 space-y-3 pl-6">
            <div>
              <label className="block text-[0.6875rem] font-semibold text-gray-500 uppercase mb-1">Mô tả chi tiết</label>
              <textarea
                rows={3}
                maxLength={5000}
                className="input-field text-sm resize-y"
                placeholder="Mô tả mục tiêu, yêu cầu và kết quả cần đạt..."
                value={item.description}
                onChange={(e) => onChange({ description: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-[0.6875rem] font-semibold text-gray-500 uppercase mb-1">Nhãn</label>
              <div className="flex flex-wrap gap-1.5">
                {allLabels.map((l) => {
                  const active = item.labels.includes(l);
                  return (
                    <button
                      key={l}
                      type="button"
                      onClick={() => onChange({
                        labels: active ? item.labels.filter((x) => x !== l) : [...item.labels, l],
                      })}
                      className={`text-xs px-2.5 py-1 rounded-full border transition-all ${
                        active ? `${labelColors[l]} border-transparent font-medium` : 'border-gray-200 text-gray-500 hover:border-gray-400'
                      }`}
                    >
                      {l}
                    </button>
                  );
                })}
              </div>
            </div>

            {members.length > 0 && (
              <div>
                <label className="block text-[0.6875rem] font-semibold text-gray-500 uppercase mb-1">Giao cho</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                  {members.map((m) => {
                    const name = m.CandidateProfile?.User?.full_name || 'Thành viên';
                    const checked = item.assignee_ids.includes(m.id);
                    return (
                      <label
                        key={m.id}
                        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                          checked ? 'bg-primary-50 border-primary-200 text-primary-900' : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="rounded accent-primary-600"
                          checked={checked}
                          onChange={() => onChange({
                            assignee_ids: checked
                              ? item.assignee_ids.filter((id) => id !== m.id)
                              : [...item.assignee_ids, m.id],
                          })}
                        />
                        <span className="truncate font-medium flex-1">{name}</span>
                        <span className="text-[0.625rem] text-gray-400 flex-shrink-0">
                          {memberRoleLabels[m.role] || m.role} · {workload[m.id] || 0} task
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label className="block text-[0.6875rem] font-semibold text-gray-500 uppercase mb-1">
                Công việc con ({item.sub_tasks.length})
              </label>
              <div className="space-y-1.5 mb-2">
                {item.sub_tasks.map((st, sIdx) => (
                  <div key={sIdx} className="flex items-center gap-2 bg-gray-50 rounded-lg px-2.5 py-1.5 border border-gray-100">
                    <span className="w-3.5 h-3.5 rounded border border-gray-300 inline-block flex-shrink-0" />
                    <input
                      className="text-xs text-gray-800 bg-transparent flex-1 focus:outline-none"
                      maxLength={255}
                      value={st}
                      onChange={(e) => {
                        const next = [...item.sub_tasks];
                        next[sIdx] = e.target.value;
                        onChange({ sub_tasks: next });
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => onChange({ sub_tasks: item.sub_tasks.filter((_, j) => j !== sIdx) })}
                      className="text-gray-300 hover:text-red-500"
                      aria-label="Xóa subtask"
                    >
                      <Icon name="x" className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  className="input-field !py-1.5 text-xs flex-1"
                  maxLength={255}
                  placeholder="Thêm công việc con..."
                  value={subInput}
                  onChange={(e) => setSubInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addSub();
                    }
                  }}
                />
                <button type="button" onClick={addSub} className="btn-secondary px-3 py-1 text-xs">+</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Modal dùng Gemini AI đọc tài liệu đặc tả (PDF/DOCX/TXT/MD/CSV/JSON/Ảnh hoặc văn bản dán)
 * hoặc gợi ý danh sách task tiếp theo theo ngữ cảnh Dự án & Thành viên trong Workspace.
 */
export default function AiTaskModal({
  workspace,
  members = [],
  workload = {},
  existingCount = 0,
  initialMode = 'document',
  initialPrompt = '',
  priorityMeta,
  labelColors,
  memberRoleLabels,
  onClose,
  onCreated,
}) {
  const qc = useQueryClient();
  const fileRef = useRef(null);
  const [mode, setMode] = useState(initialMode);
  const [file, setFile] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showRawText, setShowRawText] = useState(false);
  const [rawText, setRawText] = useState('');
  const [prompt, setPrompt] = useState(initialPrompt);
  const [maxTasks, setMaxTasks] = useState(initialMode === 'suggest' ? 6 : 15);
  const [preview, setPreview] = useState(null); // { summary, items }

  useEscapeKey(onClose);

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setMaxTasks(nextMode === 'suggest' ? 6 : 15);
    setPreview(null);
  };

  const handleSelectFile = (f) => {
    if (!f) return;
    const ext = `.${(f.name.split('.').pop() || '').toLowerCase()}`;
    if (!ACCEPTED_DOC_EXTS.includes(ext)) {
      toast.error(`Định dạng không hỗ trợ. Chấp nhận: ${ACCEPTED_DOC_EXTS.join(', ')}`);
      return;
    }
    if (f.size > MAX_DOC_BYTES) {
      toast.error('Dung lượng file tối đa là 10MB');
      return;
    }
    setFile(f);
  };

  const generateMut = useMutation({
    meta: { noRefresh: true }, // chỉ gợi ý, chưa lưu gì
    mutationFn: () => taskApi.aiGenerateTasks(workspace.id, {
      mode,
      file: mode === 'document' ? file : undefined,
      raw_text: mode === 'document' ? rawText : undefined,
      prompt: prompt.trim() || undefined,
      max_tasks: maxTasks,
    }),
    onSuccess: (res) => {
      const data = res.data?.data;
      const tasks = Array.isArray(data?.tasks) ? data.tasks : [];
      if (!tasks.length) {
        toast.error('AI chưa gợi ý được task nào, hãy bổ sung mô tả');
        return;
      }
      setPreview({
        summary: data.summary || '',
        items: tasks.map((t, idx) => ({
          ...t,
          _key: `${Date.now()}-${idx}`,
          checked: !t.duplicate_of,
          expanded: idx === 0,
          labels: Array.isArray(t.labels) ? t.labels : [],
          assignee_ids: Array.isArray(t.assignee_ids) ? t.assignee_ids : [],
          sub_tasks: Array.isArray(t.sub_tasks) ? t.sub_tasks : [],
          deadline: t.deadline || '',
        })),
      });
      toast.success(`Gemini đã tạo bản xem trước ${tasks.length} task!`);
    },
    onError: (e) => toast.error(e.response?.data?.message || 'Không gọi được Gemini AI. Vui lòng thử lại.'),
  });

  const bulkMut = useMutation({
    mutationFn: (tasks) => taskApi.bulkCreateTasks(workspace.id, tasks),
    onSuccess: (res) => {
      const createdCount = res.data?.count || 0;
      qc.invalidateQueries({ queryKey: ['workspace-tasks', workspace.id] });
      qc.invalidateQueries({ queryKey: ['workspace', workspace.id] });
      qc.invalidateQueries({ queryKey: ['workspace-stats', workspace.id] });
      qc.invalidateQueries({ queryKey: ['my-tasks'] });
      qc.invalidateQueries({ queryKey: ['my-workspaces'] });
      toast.success(`Đã tạo ${createdCount} task vào cột "Cần làm"!`);
      onCreated?.();
    },
    onError: (e) => toast.error(e.response?.data?.message || 'Tạo hàng loạt task thất bại'),
  });

  const canRunDocument = Boolean(file || rawText.trim() || prompt.trim());
  const selectedItems = preview?.items.filter((it) => it.checked) || [];
  const allChecked = Boolean(preview?.items.length) && selectedItems.length === preview.items.length;
  const hasInvalidTitle = selectedItems.some((it) => !it.title.trim());

  const updateItem = (idx, patch) => {
    setPreview((prev) => {
      if (!prev) return prev;
      const items = prev.items.map((it, i) => (i === idx ? { ...it, ...patch } : it));
      return { ...prev, items };
    });
  };

  const toggleAll = () => {
    setPreview((prev) => {
      if (!prev) return prev;
      const nextChecked = !allChecked;
      return { ...prev, items: prev.items.map((it) => ({ ...it, checked: nextChecked })) };
    });
  };

  const handleBulkCreate = () => {
    if (!selectedItems.length || hasInvalidTitle) return;
    const payload = selectedItems.map((it) => ({
      title: it.title.trim(),
      description: it.description?.trim() || null,
      priority: it.priority || 'MEDIUM',
      labels: it.labels,
      deadline: it.deadline || null,
      assignee_ids: it.assignee_ids,
      sub_tasks: it.sub_tasks.map((s) => s.trim()).filter(Boolean),
    }));
    bulkMut.mutate(payload);
  };

  const busy = generateMut.isPending || bulkMut.isPending;

  return createPortal(
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-[70] p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-label="Tạo task bằng Gemini AI"
    >
      <div className="bg-white rounded-2xl max-w-3xl w-full shadow-2xl max-h-[92vh] flex flex-col overflow-hidden animate-fade-in">
        {/* Header */}
        <div className="flex items-center gap-3 px-6 py-4 border-b border-gray-100 flex-shrink-0">
          <span className="w-9 h-9 rounded-xl bg-primary-600 text-white flex items-center justify-center flex-shrink-0 shadow-sm">
            <Icon name="sparkles" className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold text-gray-900 leading-tight">Tạo & Gợi ý Task bằng Gemini AI</h2>
            <p className="text-xs text-gray-500 truncate">
              {workspace?.Project?.name || workspace?.name} · Task được tạo sẽ nằm ở cột &ldquo;Cần làm&rdquo;
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Đóng"
            className="w-8 h-8 rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-700 flex items-center justify-center disabled:opacity-40"
          >
            <Icon name="x" className="w-5 h-5" />
          </button>
        </div>

        {/* Mode tabs */}
        <div className="px-6 pt-3 pb-2 border-b border-gray-100 bg-gray-50/70 flex items-center gap-2 flex-shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={() => switchMode('document')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
              mode === 'document'
                ? 'bg-primary-600 text-white shadow-sm'
                : 'bg-white text-gray-600 border border-gray-200 hover:border-primary-300 hover:text-primary-700'
            }`}
          >
            <Icon name="document" className="w-4 h-4" />
            Đọc task từ tài liệu
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => switchMode('suggest')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
              mode === 'suggest'
                ? 'bg-primary-600 text-white shadow-sm'
                : 'bg-white text-gray-600 border border-gray-200 hover:border-primary-300 hover:text-primary-700'
            }`}
          >
            <Icon name="sparkles" className="w-4 h-4" />
            Gợi ý task thông minh
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
          {generateMut.isPending ? (
            <div className="py-14 text-center space-y-3">
              <div className="w-10 h-10 mx-auto border-4 border-primary-100 border-t-primary-600 rounded-full animate-spin" />
              <p className="text-sm font-bold text-gray-900">
                {mode === 'document'
                  ? 'Gemini đang đọc tài liệu và trích xuất danh sách task...'
                  : 'Gemini đang phân tích dự án, tiến độ & thành viên để gợi ý task...'}
              </p>
              <p className="text-xs text-gray-500">Quá trình này có thể mất khoảng 10 – 25 giây.</p>
            </div>
          ) : !preview ? (
            mode === 'document' ? (
              /* ─── Tab 1: Đọc task từ tài liệu ─── */
              <div className="space-y-4">
                <input
                  ref={fileRef}
                  type="file"
                  accept={ACCEPT_ATTR}
                  className="hidden"
                  onChange={(e) => { handleSelectFile(e.target.files?.[0]); e.target.value = ''; }}
                />

                <div
                  onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    handleSelectFile(e.dataTransfer?.files?.[0]);
                  }}
                  className={`rounded-xl border-2 border-dashed p-5 text-center transition-all ${
                    isDragging
                      ? 'border-primary-500 bg-primary-50/80'
                      : file
                      ? 'border-emerald-300 bg-emerald-50/40'
                      : 'border-gray-200 hover:border-primary-300 bg-gray-50/50'
                  }`}
                >
                  {file ? (
                    <div className="flex items-center justify-between gap-3 text-left">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center flex-shrink-0">
                          <Icon name="document" className="w-5 h-5" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-gray-900 truncate">{file.name}</p>
                          <p className="text-xs text-gray-500">{formatFileSize(file.size)} · Sẵn sàng trích xuất task</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <button type="button" onClick={() => fileRef.current?.click()} className="btn-secondary text-xs px-3 py-1.5">
                          Đổi file
                        </button>
                        <button
                          type="button"
                          onClick={() => setFile(null)}
                          className="text-xs font-medium text-rose-600 hover:bg-rose-50 px-2.5 py-1.5 rounded-lg"
                        >
                          Bỏ
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Icon name="upload" className="w-7 h-7 mx-auto text-primary-600" />
                      <div>
                        <p className="text-sm font-semibold text-gray-800">
                          Kéo thả tài liệu đặc tả, biên bản họp hoặc ảnh vào đây
                        </p>
                        <p className="text-xs text-gray-500 mt-0.5">
                          Hỗ trợ <b>.pdf, .docx, .txt, .md, .csv, .json</b> hoặc ảnh (<b>.png, .jpg, .webp</b>) · Tối đa 10MB
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => fileRef.current?.click()}
                        className="btn-primary text-xs px-4 py-2 mt-1"
                      >
                        Chọn tài liệu từ máy
                      </button>
                    </div>
                  )}
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setShowRawText((v) => !v)}
                    className="text-xs font-semibold text-primary-700 hover:underline inline-flex items-center gap-1"
                  >
                    <Icon name="pencil" className="w-3.5 h-3.5" />
                    {showRawText ? 'Ẩn ô dán nội dung văn bản' : 'Hoặc dán trực tiếp nội dung tài liệu / ghi chú cuộc họp'}
                  </button>
                  {(showRawText || rawText) && (
                    <textarea
                      rows={5}
                      className="input-field text-sm mt-2 resize-y"
                      placeholder="Dán nội dung SRS, danh sách yêu cầu tính năng, biên bản họp..."
                      value={rawText}
                      onChange={(e) => setRawText(e.target.value)}
                    />
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px] gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">
                      Hướng dẫn thêm cho AI (tùy chọn)
                    </label>
                    <input
                      className="input-field text-sm"
                      placeholder="VD: Chỉ lọc task Backend & Database, chia nhỏ subtask rõ ràng..."
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">Số task tối đa</label>
                    <select
                      className="input-field text-sm"
                      value={maxTasks}
                      onChange={(e) => setMaxTasks(Number(e.target.value))}
                    >
                      {[8, 12, 15, 20].map((n) => (
                        <option key={n} value={n}>Tối đa {n} task</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            ) : (
              /* ─── Tab 2: Gợi ý task thông minh ─── */
              <div className="space-y-4">
                <div className="rounded-xl border border-primary-100 bg-primary-50/50 p-3.5 space-y-2">
                  <p className="text-xs font-bold text-primary-900">Ngữ cảnh Gemini sẽ phân tích tự động:</p>
                  <div className="flex flex-wrap gap-2 text-xs text-primary-800">
                    <span className="px-2.5 py-1 rounded-full bg-white border border-primary-100 font-medium">
                      Dự án: {workspace?.Project?.name || workspace?.name}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-white border border-primary-100 font-medium">
                      {members.length} thành viên đang hoạt động
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-white border border-primary-100 font-medium">
                      {existingCount} task hiện có (tránh trùng lặp)
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Gợi ý nhanh trọng tâm</label>
                  <div className="flex flex-wrap gap-1.5">
                    {SUGGEST_CHIPS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setPrompt(chip)}
                        className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
                          prompt === chip
                            ? 'bg-primary-600 text-white border-primary-600'
                            : 'bg-white text-gray-700 border-gray-200 hover:border-primary-300 hover:text-primary-700'
                        }`}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px] gap-3 items-start">
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">
                      Mô tả mục tiêu / yêu cầu gợi ý (tùy chọn)
                    </label>
                    <textarea
                      rows={3}
                      className="input-field text-sm resize-none"
                      placeholder="VD: Gợi ý các task cho sprint tuần này tập trung vào luồng thanh toán và kiểm thử..."
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">Số task gợi ý</label>
                    <select
                      className="input-field text-sm"
                      value={maxTasks}
                      onChange={(e) => setMaxTasks(Number(e.target.value))}
                    >
                      {[5, 6, 8, 12].map((n) => (
                        <option key={n} value={n}>{n} task</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )
          ) : (
            /* ─── Màn hình xem trước & chỉnh sửa danh sách task ─── */
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-gray-900">
                    Bản xem trước ({preview.items.length} task)
                  </p>
                  {preview.summary && (
                    <p className="text-xs text-gray-600 mt-0.5">{preview.summary}</p>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 cursor-pointer px-2.5 py-1.5 rounded-lg bg-white border border-gray-200">
                    <input
                      type="checkbox"
                      className="rounded accent-primary-600"
                      checked={allChecked}
                      onChange={toggleAll}
                    />
                    Chọn tất cả ({selectedItems.length}/{preview.items.length})
                  </label>
                  <button
                    type="button"
                    disabled={bulkMut.isPending}
                    onClick={() => setPreview(null)}
                    className="btn-secondary text-xs px-3 py-1.5"
                  >
                    ← {mode === 'document' ? 'Đọc lại' : 'Gợi ý khác'}
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                {preview.items.map((item, idx) => (
                  <TaskPreviewCard
                    key={item._key}
                    item={item}
                    index={idx}
                    members={members}
                    workload={workload}
                    priorityMeta={priorityMeta}
                    labelColors={labelColors}
                    memberRoleLabels={memberRoleLabels}
                    onChange={(patch) => updateItem(idx, patch)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-100 bg-gray-50/70 flex items-center justify-between gap-3 flex-shrink-0">
          {!preview ? (
            <>
              <p className="text-xs text-gray-400">
                Bạn có thể xem trước, chỉnh sửa và bỏ chọn từng task trước khi lưu vào bảng.
              </p>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button type="button" disabled={busy} onClick={onClose} className="btn-secondary px-4 py-2 text-sm">
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={busy || (mode === 'document' && !canRunDocument)}
                  onClick={() => generateMut.mutate()}
                  className="btn-primary px-5 py-2 text-sm"
                >
                  <Icon name="sparkles" className="w-4 h-4" />
                  {mode === 'document' ? 'Đọc tài liệu & Trích xuất Task' : 'Gợi ý Task bằng Gemini'}
                </button>
              </div>
            </>
          ) : (
            <>
              <span className="text-xs text-gray-500">
                {hasInvalidTitle
                  ? <span className="text-red-500 font-medium">Các task được chọn không được để trống tiêu đề</span>
                  : `Sẽ thêm ${selectedItems.length} task mới vào cột "Cần làm"`}
              </span>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button type="button" disabled={busy} onClick={onClose} className="btn-secondary px-4 py-2 text-sm">
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={busy || !selectedItems.length || hasInvalidTitle}
                  onClick={handleBulkCreate}
                  className="btn-primary px-5 py-2 text-sm"
                >
                  {bulkMut.isPending ? 'Đang tạo task...' : `Tạo ${selectedItems.length} task vào cột "Cần làm"`}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
