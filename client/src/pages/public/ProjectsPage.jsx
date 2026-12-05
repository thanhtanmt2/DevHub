import { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { projectJobApi } from '@/api/projectJobApi';
import { candidateApi } from '@/api/candidateApi';
import { skillApi } from '@/api/skillApi';
import { useAuth } from '@/contexts/AuthContext';
import CvSelector from '@/components/candidate/CvSelector';
import LoadingSpinner from '@/components/common/LoadingSpinner';
import toast from 'react-hot-toast';
import Icon, { IconBadge } from '@/components/common/Icon';
import useEscapeKey from '@/hooks/useEscapeKey';
import { SkillTag } from '@/components/common/Badges';
import ProjectJobDetailView from '@/components/job/ProjectJobDetailView';
import SaveJobButton from '@/components/job/SaveJobButton';
import { DeadlineChip, MetaItem } from '@/components/job/JobParts';
import { AiModeSwitch, AiMatchBadge } from '@/components/job/AiMatchComponents';
import { SearchBand, BandSelect, FilterSidebar, FilterGroup, RadioList, ResultsHeader } from '@/components/job/JobListFilters';
import CompanyLogo, { DEVHUB_COMPANY } from '@/components/common/CompanyLogo';
import { timeAgo } from '@/utils/timeAgo';
import { EXPERIENCE_LABELS, deadlineInfo } from '@/utils/jobMeta';

const SORTS = [
  { value: 'newest', label: 'Mới đăng nhất' },
  { value: 'deadline', label: 'Sắp hết hạn' },
  { value: 'budget', label: 'Thù lao cao nhất' },
];
const EMPTY_FILTERS = { skill_id: '', experience: '', sort: 'newest' };
const ALLOWED_SORTS = new Set(['newest', 'deadline', 'budget', 'match', 'ai_match']);

const formatSalary = (amount) => {
  if (!amount) return 'Thỏa thuận';
  return `${new Intl.NumberFormat('vi-VN').format(amount)}đ`;
};

export default function ProjectsPage() {
  const { user, isCandidate, openLoginModal } = useAuth();
  const qc = useQueryClient();


  // Từ khóa / kỹ năng có thể đến từ trang chủ qua đường dẫn (?keyword=...&skill_id=...&sort=ai_match)
  const [searchParams] = useSearchParams();
  const initialKeyword = searchParams.get('keyword') || '';
  const urlSort = searchParams.get('sort') || '';
  const initialSort = ALLOWED_SORTS.has(urlSort) ? urlSort : 'newest';

  const [filters, setFilters] = useState({
    ...EMPTY_FILTERS,
    keyword: initialKeyword,
    skill_id: searchParams.get('skill_id') || '',
    sort: initialSort,
    page: 1,
  });
  const setFilter = (patch) => setFilters((prev) => ({ ...prev, ...patch, page: 1 }));

  // Bản nháp: từ khóa + ô chọn trên dải tìm kiếm chỉ đổi bản nháp, bấm "Tìm kiếm" mới áp dụng vào `filters` và gọi API. Lọc nâng cao bên trái áp dụng ngay (setBoth).
  const DRAFT_KEYS = ['keyword', 'skill_id', 'experience'];
  const pickDraft = (f) => Object.fromEntries(DRAFT_KEYS.map((k) => [k, f[k] ?? '']));
  const [draft, setDraft] = useState(() => pickDraft(filters));
  const setD = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const setBoth = (patch) => { setD(patch); setFilter(patch); }; // lọc bên trái: áp dụng ngay
  const applySearch = () => {
    setFilters((prev) => ({ ...prev, ...draft, keyword: draft.keyword.trim(), page: 1 }));
    setFilterOpen(false);
  };
  const [activeDetailJob, setActiveDetailJob] = useState(null);
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'grid' | 'by-project'
  const [filterOpen, setFilterOpen] = useState(false); // bộ lọc nâng cao trên điện thoại
  const [selectedJobForApply, setSelectedJobForApply] = useState(null);
  useEscapeKey(() => setSelectedJobForApply(null), !!selectedJobForApply);
  const [applyForm, setApplyForm] = useState({ cover_letter: '', cv_url: '' });


  const { data, isLoading } = useQuery({
    queryKey: ['project-jobs', filters, user?.id ?? 'guest'],
    queryFn: () => projectJobApi.getProjectJobs(filters),
    keepPreviousData: true,
  });

  // Ứng viên có hồ sơ: server trả personalized; mặc định xếp "Phù hợp với bạn" lên đầu (trừ khi URL chỉ định ?sort=...)
  const personalized = !!data?.data?.personalized;
  const isAiSort = filters.sort === 'ai_match';
  const sorts = personalized
    ? [{ value: 'match', label: 'Phù hợp với bạn' }, { value: 'ai_match', label: 'Đề xuất AI (ML)' }, ...SORTS]
    : SORTS;
  const autoSorted = useRef(false);
  useEffect(() => {
    if (!personalized || autoSorted.current) return;
    autoSorted.current = true;
    if (!urlSort && filters.sort === 'newest') setFilter({ sort: 'match' });
  }, [personalized]); // eslint-disable-line react-hooks/exhaustive-deps

  const { data: myAppsRes } = useQuery({
    queryKey: ['my-project-applications'],
    queryFn: () => projectJobApi.getMyProjectApplications(),
    enabled: !!user && isCandidate(),
  });

  const { data: profileRes } = useQuery({
    queryKey: ['candidate-profile'],
    queryFn: () => candidateApi.getProfile(),
    enabled: !!user && isCandidate(),
  });

  const profile = profileRes?.data?.data;
  const appliedJobIds = new Set(myAppsRes?.data?.data?.map((a) => a.project_job_id) || []);

  const { data: skillsRes } = useQuery({
    queryKey: ['public-skills'],
    queryFn: () => skillApi.getPublicSkills(),
  });

  const applyMutation = useMutation({
    mutationFn: ({ jobId, data }) => projectJobApi.applyProjectJob(jobId, data),
    onSuccess: () => {
      toast.success('Nộp đơn ứng tuyển dự án thành công!');
      setSelectedJobForApply(null);
      setApplyForm({ cover_letter: '', cv_url: '' });
      qc.invalidateQueries({ queryKey: ['project-jobs'] });
      qc.invalidateQueries({ queryKey: ['my-project-applications'] });
      qc.invalidateQueries({ queryKey: ['my-applications'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Có lỗi xảy ra khi nộp đơn');
    }
  });

  const handleApplyClick = (e, job) => {
    e.stopPropagation(); // prevent card click
    if (!user) {
      openLoginModal();
      return;
    }
    if (!isCandidate()) {
      toast.error('Chỉ tài khoản Ứng viên mới có thể nộp đơn dự án');
      return;
    }
    if (deadlineInfo(job.deadline).expired) {
      toast.error('Vị trí dự án này đã hết hạn nộp hồ sơ');
      return;
    }
    if (!profile) {
      toast.error(
        <span>
          Bạn cần tạo hồ sơ ứng viên trước.{' '}
          <a href="/candidate/profile" className="underline font-semibold">Tạo ngay →</a>
        </span>,
        { duration: 5000 }
      );
      return;
    }
    setSelectedJobForApply(job);
    setApplyForm({
      cover_letter: '',
      cv_url: profile?.cv_url || ''
    });
  };

  const handleApplySubmit = (e) => {
    e.preventDefault();
    if (!selectedJobForApply) return;
    if (!applyForm.cv_url) {
      toast.error('Vui lòng chọn hoặc tải lên file CV để nộp hồ sơ');
      return;
    }
    applyMutation.mutate({ jobId: selectedJobForApply.id, data: applyForm });
  };

  const projectJobs = data?.data?.data || [];
  useEffect(() => {
    if (!activeDetailJob) return;
    const updated = projectJobs.find((j) => j.id === activeDetailJob.id);
    if (updated) setActiveDetailJob(updated);
  }, [projectJobs]); // eslint-disable-line react-hooks/exhaustive-deps
  const pagination = data?.data?.pagination;
  const skills = skillsRes?.data?.data || [];

  // Gom các vị trí theo từng Dự án cho chế độ xem "Theo dự án"
  const groupedProjects = Object.values(
    projectJobs.reduce((acc, job) => {
      const pid = job.Project?.id || job.project_id || 'unknown';
      if (!acc[pid]) {
        acc[pid] = {
          id: pid,
          name: job.Project?.name || 'Dự án DevHub',
          description: job.Project?.description || '',
          status: job.Project?.status || 'RECRUITING',
          expected_end_date: job.Project?.expected_end_date || null,
          jobs: [],
        };
      }
      acc[pid].jobs.push(job);
      return acc;
    }, {})
  );

  const activeFilterCount = ['skill_id', 'experience'].filter((k) => filters[k]).length + (filters.keyword ? 1 : 0);
  const resetFilters = () => {
    setDraft(pickDraft({ ...EMPTY_FILTERS, keyword: '' }));
    setFilters({ ...EMPTY_FILTERS, keyword: '', page: 1 });
    setFilterOpen(false);
  };

  // Màn hình rộng: xem nhanh ở khung bên phải. Màn hình nhỏ: sang trang chi tiết riêng.
  const openJob = (job) => {
    if (window.matchMedia('(min-width: 1024px)').matches) setActiveDetailJob(job);
    else window.open(`/projects/${job.id}`, '_blank', 'noopener,noreferrer');
  };

  const panelAction = (job) => {
    if (appliedJobIds.has(job.id)) {
      return (
        <span className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg text-sm font-semibold bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
          <Icon name="check" className="w-4 h-4" strokeWidth={2.5} /> Đã nộp hồ sơ
        </span>
      );
    }
    const expired = deadlineInfo(job.deadline).expired;
    return (
      <button onClick={(e) => handleApplyClick(e, job)} disabled={expired} className="btn-primary px-6 py-2.5 whitespace-nowrap">
        {expired ? 'Đã hết hạn nộp hồ sơ' : 'Ứng tuyển vị trí này'}
      </button>
    );
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-3 pb-8">
      <SearchBand
        title="Dự án thời vụ"
        keyword={draft.keyword}
        onKeyword={(v) => setD({ keyword: v })}
        onSubmit={applySearch}
        placeholder="Tìm vị trí công việc, dự án..."
      >
        <BandSelect icon="skills" aria-label="Kỹ năng" value={draft.skill_id} onChange={(e) => setD({ skill_id: e.target.value })}>
          <option value="">Tất cả kỹ năng</option>
          {skills.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </BandSelect>
      </SearchBand>

      <div className="mt-5 grid lg:grid-cols-[17rem_minmax(0,1fr)] gap-6">
        <FilterSidebar open={filterOpen} activeCount={activeFilterCount} onReset={resetFilters}>
          <FilterGroup title="Hình thức">
            <p className="flex items-center gap-2 text-sm text-slate-700"><Icon name="globe" className="w-4 h-4 text-primary-700" />Làm việc từ xa (Remote)</p>
          </FilterGroup>
          <FilterGroup title="Kinh nghiệm">
            <RadioList name="experience" value={draft.experience} onChange={(v) => setBoth({ experience: v })}
              options={[{ value: '', label: 'Tất cả' }, ...Object.entries(EXPERIENCE_LABELS).map(([k, v]) => ({ value: k, label: v }))]} />
          </FilterGroup>
        </FilterSidebar>

        <div className="min-w-0">
          <ResultsHeader
            count={<>Tìm thấy <strong className="text-slate-900">{pagination?.total || 0}</strong> vị trí dự án thời vụ</>}
            sort={filters.sort} sortOptions={sorts} onSort={(v) => setFilter({ sort: v })}
            filtersOpen={filterOpen} onToggleFilters={() => setFilterOpen((o) => !o)} activeCount={activeFilterCount}
          />
          {personalized && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-slate-200/80 px-3.5 py-2 shadow-sm">
              <span className="text-xs text-slate-600 flex items-center gap-1.5">
                <Icon name="sparkles" className="w-4 h-4 text-primary-600 flex-shrink-0" />
                {isAiSort
                  ? 'Đang xếp hạng bằng Mô hình Học máy (AI) theo độ phù hợp với hồ sơ của bạn.'
                  : 'Chọn nhanh giữa đề xuất cơ bản theo hồ sơ và Đề xuất AI (ML).'}
              </span>
              <AiModeSwitch
                size="sm"
                mode={isAiSort ? 'ai' : 'rule'}
                ruleLabel="Phù hợp với bạn (Cơ bản)"
                onChange={(m) => setFilter({ sort: m === 'ai' ? 'ai_match' : 'match' })}
              />
            </div>
          )}
      {/* Chuyển đổi cách xem: Danh sách vị trí / Lưới thẻ / Gom theo Dự án */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <span className="text-xs text-slate-500">
          {viewMode === 'by-project'
            ? `Đang nhóm theo ${groupedProjects.length} dự án nội bộ`
            : 'Chọn vào vị trí để xem nhanh chi tiết hoặc mở trang riêng'}
        </span>
        <div className="inline-flex items-center rounded-xl bg-slate-100 p-1 gap-0.5">
          {[
            { id: 'list', label: 'Danh sách', icon: 'list' },
            { id: 'grid', label: 'Lưới thẻ', icon: 'grid' },
            { id: 'by-project', label: 'Theo dự án', icon: 'folder' },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setViewMode(m.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                viewMode === m.id
                  ? 'bg-white text-primary-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon name={m.icon} className="w-3.5 h-3.5" />
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Results Section */}
      {isLoading ? (
        <LoadingSpinner />
      ) : projectJobs.length === 0 ? (
        <div className="card text-center py-12 text-gray-400">
          <IconBadge name="search" size="lg" className="mx-auto mb-2" />
          <p>Không tìm thấy vị trí dự án phù hợp</p>
          {activeFilterCount > 0 && (
            <button onClick={resetFilters} className="mt-3 text-sm text-primary-700 font-medium hover:underline">Xóa bộ lọc để xem tất cả</button>
          )}
        </div>
      ) : (
        <div className={`flex flex-col ${activeDetailJob ? 'lg:flex-row gap-6' : ''}`}>
          {/* Danh sách vị trí */}
          <div className={`${activeDetailJob ? 'w-full lg:w-[42%] flex-shrink-0' : 'w-full'} space-y-3`}>
            {viewMode === 'by-project' ? (
              <div className="space-y-4">
                {groupedProjects.map((proj) => (
                  <div key={proj.id} className="card !p-0 overflow-hidden border border-slate-200">
                    <div className="bg-gradient-to-r from-primary-50/80 via-white to-slate-50 px-5 py-4 border-b border-slate-200 flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="w-8 h-8 rounded-lg bg-primary-600 text-white inline-flex items-center justify-center flex-shrink-0">
                            <Icon name="folder" className="w-4 h-4" />
                          </span>
                          <h3 className="font-extrabold text-base sm:text-lg text-slate-900">{proj.name}</h3>
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary-100 text-primary-700">
                            {proj.jobs.length} vị trí đang tuyển
                          </span>
                        </div>
                        {proj.description && (
                          <p className="text-xs sm:text-sm text-slate-600 mt-1.5 line-clamp-2">{proj.description}</p>
                        )}
                      </div>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {proj.jobs.map((job) => {
                        const isSelected = activeDetailJob?.id === job.id;
                        const isApplied = appliedJobIds.has(job.id);
                        const expired = deadlineInfo(job.deadline).expired;
                        return (
                          <div
                            key={job.id}
                            onClick={() => openJob(job)}
                            className={`p-4 cursor-pointer transition-colors hover:bg-primary-50/30 ${
                              isSelected ? 'bg-primary-50/50 ring-1 ring-inset ring-primary-300' : ''
                            }`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <h4 className="font-bold text-sm sm:text-base text-slate-900 hover:text-primary-700">{job.title}</h4>
                                {isAiSort && job.ai_match && <AiMatchBadge aiMatch={job.ai_match} className="mt-1.5" />}
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1">
                                  <MetaItem icon="globe">Làm việc từ xa</MetaItem>
                                  <MetaItem icon="clock">{EXPERIENCE_LABELS[job.experience]}</MetaItem>
                                  {job.quantity > 1 && <MetaItem icon="users">{job.quantity} người</MetaItem>}
                                  <DeadlineChip deadline={job.deadline} />
                                </div>
                                {job.Skills?.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5 mt-2">
                                    {job.Skills.slice(0, 5).map((s) => <SkillTag key={s.id} name={s.name} />)}
                                  </div>
                                )}
                              </div>
                              <div className="flex flex-col items-end gap-2 flex-shrink-0">
                                <span className="text-primary-700 font-bold text-sm sm:text-base">{formatSalary(job.budget)}</span>
                                <div className="flex items-center gap-2">
                                  <SaveJobButton type="project" id={job.id} className="!w-8 !h-8" />
                                  {isApplied ? (
                                    <span className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 inline-flex items-center gap-1">
                                      <Icon name="check" className="w-3.5 h-3.5" strokeWidth={2.5} /> Đã ứng tuyển
                                    </span>
                                  ) : (
                                    <button
                                      onClick={(e) => handleApplyClick(e, job)}
                                      disabled={expired}
                                      className="btn-primary text-xs py-1.5 px-3.5 whitespace-nowrap"
                                    >
                                      {expired ? 'Hết hạn' : 'Ứng tuyển'}
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
            <div className={viewMode === 'grid' && !activeDetailJob ? 'grid grid-cols-1 md:grid-cols-2 gap-4' : 'space-y-3'}>
            {projectJobs.map((job) => {
              const isSelected = activeDetailJob?.id === job.id;
              const isApplied = appliedJobIds.has(job.id);
              const expired = deadlineInfo(job.deadline).expired;

              return (
                <div
                  key={job.id}
                  onClick={() => openJob(job)}
                  className={`card !p-4 cursor-pointer transition-all duration-200 border-2 border-l-4 ${
                    isSelected
                      ? 'border-primary-500 ring-2 ring-primary-100 bg-primary-50/30 shadow-md'
                      : 'border-transparent border-l-primary-400 hover:border-primary-200 hover:border-l-primary-500 hover:shadow-lift hover:-translate-y-0.5'
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <CompanyLogo company={DEVHUB_COMPANY} className="w-12 h-12" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="font-semibold text-base text-gray-900 leading-snug">{job.title}</h3>
                        <span className="text-primary-700 font-bold whitespace-nowrap">{formatSalary(job.budget)}</span>
                      </div>

                      <p className="text-sm text-gray-500 mt-0.5 truncate">
                        <span className="uppercase tracking-wide">DevHub</span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span className="font-medium text-primary-700">{job.Project?.name}</span>
                      </p>
                      {isAiSort && job.ai_match && <AiMatchBadge aiMatch={job.ai_match} className="mt-1.5" />}

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5">
                        <MetaItem icon="globe">Làm việc từ xa</MetaItem>
                        <MetaItem icon="clock">{EXPERIENCE_LABELS[job.experience]}</MetaItem>
                        <MetaItem icon="users">{job.quantity > 1 ? `${job.quantity} người` : ''}</MetaItem>
                      </div>

                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {job.Skills?.slice(0, 4).map((s) => <SkillTag key={s.id} name={s.name} />)}
                        {job.Skills?.length > 4 && <span className="text-xs text-gray-400 self-center">+{job.Skills.length - 4}</span>}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 mt-2 pt-2 border-t border-slate-100">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ring-1 ring-inset bg-primary-50 text-primary-700 ring-primary-200">
                            <Icon name="sparkles" className="w-3.5 h-3.5" />Dự án thời vụ
                          </span>
                          <DeadlineChip deadline={job.deadline} />
                        </div>
                        <div className="flex items-center gap-3">
                          {job.created_at && <span className="text-xs text-slate-400">Đăng {timeAgo(job.created_at)}</span>}
                          <SaveJobButton type="project" id={job.id} className="!w-8 !h-8" />
                          {isApplied ? (
                            <span className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 inline-flex items-center gap-1">
                              <Icon name="check" className="w-3.5 h-3.5" strokeWidth={2.5} /> Đã ứng tuyển
                            </span>
                          ) : (
                            <button
                              onClick={(e) => handleApplyClick(e, job)}
                              disabled={expired}
                              className="btn-primary text-xs py-1.5 px-4 whitespace-nowrap"
                            >
                              {expired ? 'Hết hạn' : 'Ứng tuyển'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            </div>
            )}

            {/* Pagination */}
            {pagination && pagination.totalPages > 1 && (
              <div className="flex justify-center gap-2 mt-6">
                {Array.from({ length: pagination.totalPages }, (_, i) => i + 1).map((p) => (
                  <button
                    key={p}
                    onClick={() => setFilters({ ...filters, page: p })}
                    className={`w-9 h-9 rounded-lg text-sm font-medium ${
                      p === filters.page
                        ? 'bg-primary-600 text-white'
                        : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Khung xem nhanh chi tiết (màn hình rộng) */}
          {activeDetailJob && (
            <div className="hidden lg:block flex-1 min-w-0 sticky top-36 self-start animate-fade-in">
              <div className="card border border-primary-200 shadow-xl bg-white max-h-[calc(100vh-10rem)] overflow-y-auto">
                <div className="flex items-center justify-between gap-3 pb-3 mb-4 border-b border-gray-100">
                  <Link
                    to={isAiSort ? `/projects/${activeDetailJob.id}?ai=1` : `/projects/${activeDetailJob.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-primary-700 hover:underline"
                  >
                    <Icon name="external" className="w-4 h-4" />Mở trang chi tiết
                  </Link>
                  <button
                    onClick={() => setActiveDetailJob(null)}
                    className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
                    title="Đóng khung chi tiết"
                    aria-label="Đóng"
                  >
                    <Icon name="x" className="w-5 h-5" />
                  </button>
                </div>
                <ProjectJobDetailView compact job={activeDetailJob} action={panelAction(activeDetailJob)} showAiAnalysis={isAiSort} />
              </div>
            </div>
          )}
        </div>
      )}

        </div>
      </div>

      {/* Apply Modal */}
      {selectedJobForApply && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 animate-fade-in">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 shadow-2xl">
            <h2 className="text-xl font-bold mb-1">Ứng tuyển vị trí dự án</h2>
            <p className="text-sm font-medium text-primary-700 mb-1">{selectedJobForApply.title}</p>
            <p className="text-xs text-gray-500 mb-4"><Icon name="folder" className="w-3.5 h-3.5 mr-1" />Dự án: {selectedJobForApply.Project?.name}</p>

            <form onSubmit={handleApplySubmit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Thư giới thiệu (Cover Letter)
                </label>
                <textarea
                  className="input-field"
                  rows={4}
                  required
                  placeholder="Giới thiệu năng lực, kinh nghiệm thực chiến và cam kết hoàn thành dự án..."
                  value={applyForm.cover_letter}
                  onChange={(e) => setApplyForm({ ...applyForm, cover_letter: e.target.value })}
                />
              </div>

              {/* CV Selector */}
              <CvSelector
                profile={profile}
                value={applyForm.cv_url}
                onChange={(url) => setApplyForm({ ...applyForm, cv_url: url })}
              />

              <div className="flex justify-end gap-3 mt-6">
                <button
                  type="button"
                  onClick={() => setSelectedJobForApply(null)}
                  className="btn-secondary"
                  disabled={applyMutation.isPending}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={applyMutation.isPending}
                >
                  {applyMutation.isPending ? 'Đang gửi...' : 'Xác nhận nộp đơn'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
