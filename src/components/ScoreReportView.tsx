import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  FileText,
  Printer,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import type { ScoreReport } from '../types/exam';
import { APP_BADGE } from '../config/brand';

interface ScoreReportViewProps {
  report: ScoreReport;
  returnLabel?: string;
  onBackToHome: () => void;
  onRetake: (examId: string) => void;
}

type ReviewFilter = 'all' | 'incorrect' | 'correct' | 'writing';

export const ScoreReportView: React.FC<ScoreReportViewProps> = ({
  report,
  returnLabel = 'Về danh sách đề',
  onBackToHome,
  onRetake,
}) => {
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all');
  const [partFilter, setPartFilter] = useState<string>('all');

  // Position on the 100-150 normalized Score Scale bar
  const scalePercent = Math.max(0, Math.min(100, ((report.scale - 100) / 50) * 100));
  const accuracyPct =
    report.maxScore > 0 ? Math.round((report.score / report.maxScore) * 100) : 0;

  const counts = useMemo(() => {
    const incorrect = report.details.filter(
      (d) => d.type === 'objective' && !d.isCorrect
    ).length;
    const correct = report.details.filter(
      (d) => d.type === 'objective' && Boolean(d.isCorrect)
    ).length;
    const writing = report.details.filter((d) => d.type === 'writing').length;
    return {
      all: report.details.length,
      incorrect,
      correct,
      writing,
    };
  }, [report.details]);

  const partOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    report.details.forEach((d) => {
      if (!seen.has(d.partTitle)) {
        seen.add(d.partTitle);
        list.push(d.partTitle);
      }
    });
    return list;
  }, [report.details]);

  const filteredDetails = useMemo(() => {
    return report.details.filter((d) => {
      if (partFilter !== 'all' && d.partTitle !== partFilter) return false;
      if (reviewFilter === 'incorrect') return d.type === 'objective' && !d.isCorrect;
      if (reviewFilter === 'correct') return d.type === 'objective' && Boolean(d.isCorrect);
      if (reviewFilter === 'writing') return d.type === 'writing';
      return true;
    });
  }, [report.details, reviewFilter, partFilter]);

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-[#14213D] flex flex-col">
      <div className="portal-ribbon shrink-0" />

      {/* Header */}
      <header className="bg-[#14213D] text-white px-4 sm:px-6 lg:px-10 py-3.5 flex items-center justify-between gap-4 border-b border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-md bg-[#4338CA] flex items-center justify-center font-display font-black text-xs shrink-0">
            {APP_BADGE}
          </div>
          <span className="font-display font-bold text-sm sm:text-base truncate">
            Báo cáo kết quả luyện tập
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0 print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white transition cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">In / Lưu PDF</span>
          </button>
          <button
            type="button"
            onClick={() => onRetake(report.examId)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white transition cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Làm lại
          </button>
          <button
            type="button"
            onClick={onBackToHome}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#4338CA] hover:bg-[#3730A3] text-xs font-display font-bold text-white transition cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            {returnLabel}
          </button>
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 space-y-8 flex-1">
        {/* Top Summary Statement */}
        <section className="bg-white border border-[#D5DDE7] rounded-xl overflow-hidden portal-card">
          <div className="h-1 bg-gradient-to-r from-[#14213D] via-[#4338CA] to-[#0D9488]" />
          <div className="p-6 sm:p-8 space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-1.5">
                <p className="text-xs font-bold tracking-wide text-[#4338CA] uppercase">
                  Kết quả bài thi (Tham khảo)
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-black text-[#14213D]">
                  {report.examTitle}
                </h1>
                <div className="text-sm text-[#52627A] flex flex-wrap items-center gap-2 font-mono tabular-nums">
                  <span className="font-sans font-bold text-[#14213D]">{report.guestName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{report.id}</span>
                  {report.attemptId && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        data-testid="report-attempt-id"
                        className="font-semibold text-[#4338CA]"
                      >
                        Mã lượt: {report.attemptId}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{report.date}</span>
                  {report.isLate && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-sans font-bold text-amber-700">
                        Nộp muộn (quá giờ quy định)
                      </span>
                    </>
                  )}
                </div>
                {report.attemptId && counts.writing > 0 && (
                  <p className="text-xs text-[#52627A]">
                    Hãy lưu lại mã lượt <strong className="font-mono text-[#14213D]">{report.attemptId}</strong> để tra cứu điểm và nhận xét Writing sau khi giáo viên chấm.
                  </p>
                )}
              </div>

              <div className="flex items-center gap-6 border-t md:border-t-0 md:border-l border-slate-200 pt-4 md:pt-0 md:pl-8 shrink-0">
                <div>
                  <div className="text-xs font-semibold text-[#52627A]">
                    Thang điểm quy đổi (ước tính)
                  </div>
                  <div
                    data-testid="report-scale-score"
                    className="font-mono tabular-nums text-4xl font-extrabold text-[#4338CA] mt-0.5"
                  >
                    {report.scale}
                  </div>
                  <div className="text-xs font-bold text-[#14213D] mt-0.5">
                    {report.cefr} <span className="font-normal text-[#52627A]">(ước tính)</span>
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-xs font-sans font-semibold text-[#52627A]">
                    Phần trắc nghiệm
                  </div>
                  <div className="text-2xl font-bold text-[#14213D] mt-0.5">
                    {report.score}/{report.maxScore}
                  </div>
                  <div className="text-xs text-[#52627A]">{accuracyPct}% chính xác</div>
                </div>
              </div>
            </div>

            {/* Banded Score Scale Ruler (100 - 150) */}
            <div className="pt-5 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#52627A]">
                <span>100 · Band 1</span>
                <span>120 · Pass</span>
                <span>133 · Merit</span>
                <span>140 · Distinction</span>
                <span>150</span>
              </div>
              <div className="relative pt-1 pb-2">
                <div className="h-3.5 rounded-full overflow-hidden flex border border-slate-200">
                  <div className="w-[40%] bg-slate-200" title="100-119 Band 1" />
                  <div className="w-[26%] bg-indigo-200" title="120-132 Band 2 Pass" />
                  <div className="w-[14%] bg-indigo-400" title="133-139 Band 3 Merit" />
                  <div className="w-[20%] bg-teal-500" title="140-150 Band 4 Distinction" />
                </div>
                <div
                  aria-hidden="true"
                  style={{ left: `calc(${scalePercent}% - 8px)` }}
                  className="absolute top-0 w-4 h-5 rounded-sm bg-[#14213D] border-2 border-white shadow-md transition-all duration-300"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Per-Part Breakdown */}
        <section className="space-y-3">
          <h2 className="font-display text-base font-bold text-slate-900">Thống kê theo từng Part</h2>
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-5">Phần thi</th>
                    <th className="py-3 px-5">Loại chấm</th>
                    <th className="py-3 px-5 text-right">Kết quả</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.partBreakdown.map((p) => (
                    <tr key={p.partNumber} className="hover:bg-slate-50/70">
                      <td className="py-3 px-5 font-semibold text-slate-900">{p.title}</td>
                      <td className="py-3 px-5 text-slate-600">
                        {p.isWriting
                          ? p.writingGraded
                            ? 'Bài viết (giáo viên đã chấm)'
                            : 'Bài viết (chờ giáo viên chấm)'
                          : 'Chấm tự động phần trắc nghiệm'}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums font-bold">
                        {p.isWriting ? (
                          p.writingGraded && typeof p.writingScore === 'number' ? (
                            <span className="text-emerald-700">
                              {p.writingScore} / {p.writingMaxScore ?? 15}
                            </span>
                          ) : (
                            <span className="font-sans text-amber-700">Chưa chấm, chờ giáo viên</span>
                          )
                        ) : (
                          <span className="text-slate-900">
                            {p.score} / {p.max}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* IELTS Sparta-Style Mistakes & Correction Question Review */}
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                {report.answersVisible === false
                  ? 'Kết quả đúng / sai từng câu'
                  : 'Xem lại đáp án & Lỗi sai chi tiết'}
              </h2>
              {report.answersVisible === false && (
                <p className="text-xs text-slate-500 mt-0.5">
                  Đề thi này đang ẩn đáp án chi tiết sau khi nộp — chỉ hiển thị câu đúng hoặc sai.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <div
                role="tablist"
                aria-label="Lọc câu hỏi trong báo cáo"
                className="inline-flex items-center bg-white border border-[#D5DDE7] rounded-lg p-0.5 gap-0.5 text-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={reviewFilter === 'all'}
                  onClick={() => setReviewFilter('all')}
                  className={`px-2.5 py-1 rounded-md font-display font-bold transition whitespace-nowrap cursor-pointer ${
                    reviewFilter === 'all'
                      ? 'bg-[#14213D] text-white'
                      : 'text-[#52627A] hover:text-[#14213D]'
                  }`}
                >
                  Tất cả ({counts.all})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={reviewFilter === 'incorrect'}
                  onClick={() => setReviewFilter('incorrect')}
                  className={`px-2.5 py-1 rounded-md font-display font-bold transition whitespace-nowrap cursor-pointer ${
                    reviewFilter === 'incorrect'
                      ? 'bg-rose-600 text-white'
                      : 'text-rose-700 hover:bg-rose-50'
                  }`}
                >
                  Câu sai ({counts.incorrect})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={reviewFilter === 'correct'}
                  onClick={() => setReviewFilter('correct')}
                  className={`px-2.5 py-1 rounded-md font-display font-bold transition whitespace-nowrap cursor-pointer ${
                    reviewFilter === 'correct'
                      ? 'bg-emerald-600 text-white'
                      : 'text-emerald-700 hover:bg-emerald-50'
                  }`}
                >
                  Câu đúng ({counts.correct})
                </button>
                {counts.writing > 0 && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={reviewFilter === 'writing'}
                    onClick={() => setReviewFilter('writing')}
                    className={`px-2.5 py-1 rounded-md font-display font-bold transition whitespace-nowrap cursor-pointer ${
                      reviewFilter === 'writing'
                        ? 'bg-[#4338CA] text-white'
                        : 'text-[#4338CA] hover:bg-indigo-50'
                    }`}
                  >
                    Bài viết ({counts.writing})
                  </button>
                )}
              </div>

              {partOptions.length > 1 && (
                <select
                  aria-label="Lọc theo phần thi"
                  value={partFilter}
                  onChange={(e) => setPartFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-semibold bg-white border border-[#D5DDE7] rounded-lg text-[#14213D] cursor-pointer"
                >
                  <option value="all">Tất cả các Part</option>
                  {partOptions.map((title) => (
                    <option key={title} value={title}>
                      {title}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredDetails.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Không có câu hỏi nào khớp với bộ lọc hiện tại.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredDetails.map((d) => (
                  <div
                    key={d.questionId}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-sm"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <span className="font-mono tabular-nums font-bold text-slate-900 w-10 shrink-0 pt-0.5">
                        Q{d.number}
                      </span>
                      <div className="min-w-0 space-y-1.5 flex-1">
                        <div className="text-xs text-slate-500">{d.partTitle}</div>
                        {d.type === 'writing' ? (
                          <div className="text-sm text-slate-700 whitespace-pre-wrap bg-slate-50 border border-slate-200 rounded-lg p-3 mt-1">
                            {d.userAns}
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                            <span>
                              Bài làm:{' '}
                              <strong
                                className={d.isCorrect ? 'text-emerald-700' : 'text-rose-700'}
                              >
                                {d.userAns}
                              </strong>
                            </span>
                            {!d.isCorrect && d.expected && (
                              <span className="text-slate-600">
                                Đáp án đúng:{' '}
                                <strong className="text-slate-900">{d.expected}</strong>
                              </span>
                            )}
                          </div>
                        )}

                        {d.type === 'writing' && d.teacherFeedback && d.teacherFeedback.trim() && (
                          <div
                            data-testid={`writing-teacher-feedback-${d.number}`}
                            className="mt-2 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-950 leading-relaxed"
                          >
                            <strong className="font-display">Nhận xét của giáo viên: </strong>
                            <span className="whitespace-pre-wrap">{d.teacherFeedback}</span>
                          </div>
                        )}

                        {d.explanation && d.explanation.trim() && (
                          <div className="mt-2 bg-indigo-50/70 border border-indigo-200/80 rounded-lg px-3 py-2 text-xs text-indigo-950 flex items-start gap-2 leading-relaxed">
                            <BookOpen
                              className="w-3.5 h-3.5 text-[#4338CA] shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                            <div>
                              <strong className="font-display">Giải thích: </strong>
                              <span>{d.explanation}</span>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-1.5 text-xs font-semibold pt-0.5">
                      {d.type === 'writing' ? (
                        typeof d.teacherScore === 'number' ? (
                          <span
                            data-testid={`writing-teacher-score-${d.number}`}
                            className="inline-flex items-center gap-1.5 text-emerald-700 font-mono tabular-nums"
                          >
                            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                            Điểm Writing: {d.teacherScore}/{d.teacherMaxScore ?? 15}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-amber-700 font-mono tabular-nums">
                            <FileText className="w-4 h-4" aria-hidden="true" />
                            Chờ giáo viên ({d.wordCount ?? 0} từ)
                          </span>
                        )
                      ) : d.isCorrect ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                          Đúng
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-700">
                          <XCircle className="w-4 h-4" aria-hidden="true" />
                          Sai
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
};
