import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpenCheck,
  Clock,
  FileText,
  Headphones,
  Layers,
  LogOut,
  Play,
  Search,
  X,
} from 'lucide-react';
import type { Exam, ExamSkill, ScoreReport } from '../types/exam';
import { getAllQuestions } from '../utils/examLogic';
import { fetchCandidateReportByAttemptId } from '../services/portalApi';
import { APP_BADGE, APP_FULL_TITLE, DISCLAIMER_TEXT } from '../config/brand';

interface GuestHomeProps {
  guestName: string;
  exams: Exam[];
  recentResults: ScoreReport[];
  onStartExam: (examId: string, startPartIdx?: number) => void;
  onViewReport: (report: ScoreReport) => void;
  onSwitchRole: () => void;
}

type SkillFilter = 'all' | ExamSkill;

export const GuestHome: React.FC<GuestHomeProps> = ({
  guestName,
  exams,
  recentResults,
  onStartExam,
  onViewReport,
  onSwitchRole,
}) => {
  const [skillFilter, setSkillFilter] = useState<SkillFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [briefingExam, setBriefingExam] = useState<Exam | null>(null);
  const [attemptLookupCode, setAttemptLookupCode] = useState('');
  const [attemptLookupLoading, setAttemptLookupLoading] = useState(false);
  const [attemptLookupError, setAttemptLookupError] = useState('');

  const handleLookupAttempt = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = attemptLookupCode.trim();
    if (!trimmed) {
      setAttemptLookupError('Vui lòng nhập mã lượt thi (ví dụ: ATT-...).');
      return;
    }
    setAttemptLookupLoading(true);
    setAttemptLookupError('');
    try {
      const report = await fetchCandidateReportByAttemptId(trimmed);
      onViewReport(report);
    } catch (err: unknown) {
      setAttemptLookupError(
        err instanceof Error ? err.message : 'Không tìm thấy báo cáo cho mã lượt thi này.'
      );
    } finally {
      setAttemptLookupLoading(false);
    }
  };

  const myResults = useMemo(
    () => recentResults.filter((r) => r.guestName.toLowerCase() === guestName.toLowerCase()),
    [recentResults, guestName]
  );

  const bestByExamId = useMemo(() => {
    const map = new Map<string, ScoreReport>();
    myResults.forEach((r) => {
      const prev = map.get(r.examId);
      if (!prev || r.scale > prev.scale) {
        map.set(r.examId, r);
      }
    });
    return map;
  }, [myResults]);

  const skillCounts = useMemo(
    () => ({
      all: exams.length,
      reading_writing: exams.filter((e) => e.skill === 'reading_writing').length,
      listening: exams.filter((e) => e.skill === 'listening').length,
    }),
    [exams]
  );

  const filteredExams = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return exams.filter((exam) => {
      if (skillFilter !== 'all' && exam.skill !== skillFilter) return false;
      if (!q) return true;
      return exam.title.toLowerCase().includes(q);
    });
  }, [exams, skillFilter, searchQuery]);

  const formatPartRange = (part: Exam['parts'][number]) => {
    if (part.questions.length === 0) return '0 câu';
    const first = part.questions[0].number;
    const last = part.questions[part.questions.length - 1].number;
    return first === last ? `Câu ${first}` : `Câu ${first}–${last}`;
  };

  return (
    <div className="min-h-[100dvh] bg-[#F4F6F9] text-[#14213D] flex flex-col">
      <div className="portal-ribbon shrink-0" />

      {/* Slim Candidate Header (44px) */}
      <header className="bg-[#14213D] text-white h-11 px-4 sm:px-6 flex items-center justify-between gap-3 border-b border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-6 h-6 rounded bg-[#4338CA] flex items-center justify-center font-display font-black text-[11px] shrink-0">
            {APP_BADGE}
          </div>
          <span className="font-display font-bold text-sm truncate">{APP_FULL_TITLE}</span>
          <span className="hidden sm:inline text-slate-500" aria-hidden="true">
            ·
          </span>
          <span className="hidden sm:inline text-xs text-slate-300 truncate">{guestName}</span>
        </div>

        <button
          type="button"
          onClick={onSwitchRole}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white transition whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
          Đổi vai trò
        </button>
      </header>

      <main className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-6 flex-1">
        {/* Compact Title + Inline Skill Filter Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-baseline gap-2.5">
            <h1 className="font-display text-xl sm:text-2xl font-black tracking-tight text-[#14213D]">
              Bài thi sẵn sàng
            </h1>
            <span className="font-mono tabular-nums text-xs text-[#64748B]">
              ({exams.length})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Lọc theo kỹ năng"
              className="inline-flex items-center bg-white border border-[#D5DDE7] rounded-lg p-0.5 gap-0.5"
            >
              {(
                [
                  { key: 'all', label: `Tất cả (${skillCounts.all})` },
                  { key: 'reading_writing', label: `R&W (${skillCounts.reading_writing})` },
                  { key: 'listening', label: `Listening (${skillCounts.listening})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={skillFilter === tab.key}
                  onClick={() => setSkillFilter(tab.key)}
                  className={`px-2.5 py-1 rounded-md text-xs font-display font-bold transition whitespace-nowrap cursor-pointer ${
                    skillFilter === tab.key
                      ? 'bg-[#14213D] text-white'
                      : 'text-[#52627A] hover:text-[#14213D]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {exams.length > 4 && (
              <div className="relative w-full sm:w-52">
                <Search
                  className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm đề thi..."
                  aria-label="Tìm kiếm đề thi"
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#D5DDE7] rounded-lg focus:border-[#4338CA] outline-none"
                />
              </div>
            )}
          </div>
        </div>

        {/* Minimalist Exam Cards */}
        <section aria-label="Danh sách bộ đề thi" className="grid sm:grid-cols-2 gap-4">
          {filteredExams.map((exam) => {
            const totalQuestions = getAllQuestions(exam).length;
            const isListening = exam.skill === 'listening';
            const bestAttempt = bestByExamId.get(exam.id);

            return (
              <article
                key={exam.id}
                className="bg-white border border-[#D5DDE7] rounded-xl overflow-hidden portal-card flex flex-col justify-between hover:border-[#4338CA] transition"
              >
                <div className={`h-1 w-full ${isListening ? 'bg-amber-500' : 'bg-[#4338CA]'}`} />

                <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-bold text-[#334155]">
                        {isListening ? (
                          <Headphones className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                        ) : (
                          <BookOpenCheck className="w-3.5 h-3.5 text-[#4338CA]" aria-hidden="true" />
                        )}
                        {isListening ? 'Listening' : 'Reading & Writing'}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums font-semibold text-[#52627A]">
                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                        {exam.durationMinutes} phút
                      </span>
                    </div>

                    <h2 className="font-display text-base sm:text-lg font-bold text-[#14213D] leading-snug">
                      {exam.title}
                    </h2>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#52627A] font-mono tabular-nums">
                      <span>{exam.parts.length} Parts</span>
                      <span aria-hidden="true">·</span>
                      <span>{totalQuestions} câu</span>
                      {bestAttempt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-sans font-bold text-[#0F766E] inline-flex items-center gap-1">
                            <Award className="w-3.5 h-3.5" aria-hidden="true" />
                            Scale {bestAttempt.scale}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setBriefingExam(exam)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-display font-bold text-[#334155] transition cursor-pointer whitespace-nowrap"
                    >
                      <Layers className="w-3.5 h-3.5 text-[#4338CA]" aria-hidden="true" />
                      Chọn Part
                    </button>

                    <button
                      type="button"
                      aria-label={`Bắt đầu làm bài ${exam.title}`}
                      onClick={() => onStartExam(exam.id, 0)}
                      className="inline-flex items-center justify-center gap-1.5 bg-[#4338CA] hover:bg-[#3730A3] text-white font-display font-bold text-xs sm:text-sm py-2 px-4 rounded-lg transition cursor-pointer whitespace-nowrap"
                    >
                      <span>Bắt đầu thi</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </section>

        {/* Candidate Report Lookup by Attempt ID */}
        <section
          aria-label="Tra cứu kết quả theo mã lượt làm bài"
          className="bg-white border border-[#D5DDE7] rounded-xl p-4 sm:p-5 space-y-2.5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-bold text-[#14213D]">
                Tra cứu báo cáo &amp; điểm Writing theo mã lượt thi
              </h2>
              <p className="text-xs text-[#52627A]">
                Nhập mã lượt làm bài (VD: <span className="font-mono">ATT-...</span>) để xem lại báo cáo và điểm Writing sau khi giáo viên chấm.
              </p>
            </div>
          </div>
          <form onSubmit={handleLookupAttempt} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              data-testid="attempt-lookup-input"
              value={attemptLookupCode}
              onChange={(e) => {
                setAttemptLookupCode(e.target.value);
                if (attemptLookupError) setAttemptLookupError('');
              }}
              placeholder="Nhập mã lượt làm bài (VD: ATT-1A2B3C4D5E6F)"
              aria-label="Mã lượt làm bài"
              className="flex-1 px-3 py-2 text-xs sm:text-sm font-mono bg-[#F8FAFC] border border-[#D5DDE7] rounded-lg focus:border-[#4338CA] focus:bg-white outline-none"
            />
            <button
              type="submit"
              disabled={attemptLookupLoading}
              data-testid="attempt-lookup-btn"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#14213D] hover:bg-slate-800 disabled:opacity-50 text-white text-xs sm:text-sm font-display font-bold transition cursor-pointer whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
              {attemptLookupLoading ? 'Đang tra cứu...' : 'Xem kết quả'}
            </button>
          </form>
          {attemptLookupError && (
            <div role="alert" className="text-xs font-semibold text-rose-700">
              {attemptLookupError}
            </div>
          )}
        </section>

        {/* Compact Recent Results List */}
        {myResults.length > 0 && (
          <section className="space-y-2.5">
            <h2 className="font-display text-sm font-bold text-[#52627A] uppercase tracking-wide">
              Kết quả gần đây
            </h2>
            <div className="bg-white border border-[#D5DDE7] rounded-xl overflow-hidden divide-y divide-slate-100">
              {myResults.map((report) => (
                <div
                  key={report.id}
                  className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#F7F9FC] transition"
                >
                  <div className="min-w-0">
                    <div className="font-display font-bold text-sm text-[#14213D] truncate">
                      {report.examTitle}
                    </div>
                    <div className="text-xs text-[#52627A] font-mono tabular-nums">
                      {report.date} · {report.score}/{report.maxScore} · Scale {report.scale}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onViewReport(report)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-white text-xs font-semibold text-[#14213D] cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#4338CA]" aria-hidden="true" />
                    Báo cáo
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      <footer className="border-t border-[#D5DDE7] bg-white px-4 py-3 text-center text-[11px] text-[#52627A]">
        {DISCLAIMER_TEXT}
      </footer>

      {/* Clean Part Picker Modal */}
      {briefingExam && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="briefing-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-3 sm:p-4"
        >
          <div className="bg-white text-[#14213D] rounded-xl max-w-lg w-full max-h-[85vh] flex flex-col shadow-2xl border border-[#D5DDE7] overflow-hidden">
            <div className="px-4 py-3 bg-[#14213D] text-white flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2
                  id="briefing-modal-title"
                  className="font-display text-sm sm:text-base font-extrabold truncate"
                >
                  {briefingExam.title}
                </h2>
                <div className="text-[11px] font-mono tabular-nums text-slate-300">
                  {briefingExam.parts.length} Parts · {getAllQuestions(briefingExam).length} câu ·{' '}
                  {briefingExam.durationMinutes} phút
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBriefingExam(null)}
                aria-label="Đóng"
                className="p-1 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {briefingExam.parts.map((part, idx) => (
                <div
                  key={part.partNumber}
                  className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#F7F9FC]"
                >
                  <div className="min-w-0">
                    <div className="font-display font-bold text-xs sm:text-sm text-[#14213D] truncate">
                      {/^part\s+\d+/i.test(part.title.trim())
                        ? part.title
                        : `Part ${part.partNumber}: ${part.title}`}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#64748B]">
                      {formatPartRange(part)} ({part.questions.length} câu)
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = briefingExam.id;
                      setBriefingExam(null);
                      onStartExam(targetId, idx);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-[#4338CA] text-xs font-display font-bold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play className="w-3 h-3" aria-hidden="true" />
                    Part {part.partNumber}
                  </button>
                </div>
              ))}
            </div>

            <div className="px-4 py-2.5 bg-[#F8FAFC] border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setBriefingExam(null)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-display font-bold text-slate-700 cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetId = briefingExam.id;
                  setBriefingExam(null);
                  onStartExam(targetId, 0);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#4338CA] hover:bg-[#3730A3] text-white text-xs font-display font-bold cursor-pointer whitespace-nowrap"
              >
                <span>Thi toàn bộ đề</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
