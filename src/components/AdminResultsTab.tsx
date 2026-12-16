import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, Eye, FilePenLine, Search, X } from 'lucide-react';
import type { ScoreReport, WritingGradeInput } from '../types/exam';
import { resultsToCsv } from '../utils/examLogic';
import { saveWritingGradesToServer } from '../services/portalApi';

interface AdminResultsTabProps {
  results: ScoreReport[];
  onInspectReport: (report: ScoreReport) => void;
  onResultsUpdated: (results: ScoreReport[]) => void;
}

interface DraftWritingGrade {
  score: string;
  maxScore: string;
  feedback: string;
}

function getWritingSummary(report: ScoreReport) {
  const writingItems = report.details.filter((d) => d.type === 'writing');
  if (writingItems.length === 0) return null;
  const gradedItems = writingItems.filter((d) => typeof d.teacherScore === 'number');
  const totalScore =
    Math.round(gradedItems.reduce((acc, d) => acc + (d.teacherScore ?? 0), 0) * 10) / 10;
  const totalMax =
    Math.round(gradedItems.reduce((acc, d) => acc + (d.teacherMaxScore ?? 15), 0) * 10) / 10;
  return {
    total: writingItems.length,
    graded: gradedItems.length,
    allGraded: gradedItems.length === writingItems.length,
    totalScore,
    totalMax,
  };
}

export const AdminResultsTab: React.FC<AdminResultsTabProps> = ({
  results,
  onInspectReport,
  onResultsUpdated,
}) => {
  const [query, setQuery] = useState('');
  const [examFilter, setExamFilter] = useState('all');

  const [gradingReport, setGradingReport] = useState<ScoreReport | null>(null);
  const [draftGrades, setDraftGrades] = useState<Record<string, DraftWritingGrade>>({});
  const [savingGrades, setSavingGrades] = useState(false);
  const [gradeError, setGradeError] = useState('');
  const [statusNotice, setStatusNotice] = useState('');

  const uniqueExams = useMemo(
    () => Array.from(new Set(results.map((r) => r.examTitle))),
    [results]
  );

  const filtered = results.filter((r) => {
    const matchExam = examFilter === 'all' || r.examTitle === examFilter;
    const q = query.trim().toLowerCase();
    const matchQuery =
      !q ||
      r.guestName.toLowerCase().includes(q) ||
      r.id.toLowerCase().includes(q) ||
      (r.attemptId || '').toLowerCase().includes(q) ||
      r.examTitle.toLowerCase().includes(q);
    return matchExam && matchQuery;
  });

  const openGradingModal = (report: ScoreReport) => {
    const initialDrafts: Record<string, DraftWritingGrade> = {};
    report.details
      .filter((d) => d.type === 'writing')
      .forEach((d) => {
        initialDrafts[d.questionId] = {
          score: typeof d.teacherScore === 'number' ? String(d.teacherScore) : '',
          maxScore: String(d.teacherMaxScore ?? 15),
          feedback: d.teacherFeedback ?? '',
        };
      });
    setDraftGrades(initialDrafts);
    setGradeError('');
    setGradingReport(report);
  };

  const handleSaveWritingGrades = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gradingReport) return;

    const writingItems = gradingReport.details.filter((d) => d.type === 'writing');
    const payload: WritingGradeInput[] = [];

    for (const item of writingItems) {
      const draft = draftGrades[item.questionId];
      if (!draft || draft.score.trim() === '') {
        setGradeError(`Vui lòng nhập điểm cho Câu ${item.number} (${item.partTitle}).`);
        return;
      }
      const parsedMax = Number(draft.maxScore);
      const parsedScore = Number(draft.score);
      if (!Number.isFinite(parsedMax) || parsedMax < 1 || parsedMax > 100) {
        setGradeError(`Thang điểm tối đa của Câu ${item.number} phải nằm trong khoảng 1–100.`);
        return;
      }
      if (!Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > parsedMax) {
        setGradeError(`Điểm Câu ${item.number} phải là số từ 0 đến ${parsedMax}.`);
        return;
      }
      payload.push({
        questionId: item.questionId,
        score: parsedScore,
        maxScore: parsedMax,
        feedback: draft.feedback.trim(),
      });
    }

    setSavingGrades(true);
    setGradeError('');
    try {
      const { report: savedReport, results: updatedList } = await saveWritingGradesToServer(
        gradingReport.id,
        payload
      );
      onResultsUpdated(updatedList);
      setGradingReport(null);
      setStatusNotice(
        `Đã lưu điểm & nhận xét Writing cho thí sinh ${savedReport.guestName} (${savedReport.id}).`
      );
    } catch (err: unknown) {
      setGradeError(err instanceof Error ? err.message : 'Không thể lưu điểm bài Writing.');
    } finally {
      setSavingGrades(false);
    }
  };

  const handleExportCsv = () => {
    const csv = resultsToCsv(filtered);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `digital-exam-results-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const avgScale =
    filtered.length > 0
      ? Math.round(filtered.reduce((acc, r) => acc + r.scale, 0) / filtered.length)
      : null;

  return (
    <div className="space-y-5">
      {statusNotice && (
        <div
          role="status"
          data-testid="writing-grade-saved-notice"
          className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-4 py-3 text-sm flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>{statusNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusNotice('')}
            aria-label="Đóng thông báo"
            className="p-1 rounded hover:bg-emerald-100 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Filter & Export Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-xs">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm tên thí sinh, mã bài, mã lượt..."
              aria-label="Tìm kiếm kết quả thí sinh"
              className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg outline-none focus:border-indigo-600"
            />
          </div>

          <select
            aria-label="Lọc theo bài thi"
            value={examFilter}
            onChange={(e) => setExamFilter(e.target.value)}
            className="text-xs font-semibold border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-700"
          >
            <option value="all">Tất cả bộ đề ({results.length})</option>
            {uniqueExams.map((title) => (
              <option key={title} value={title}>
                {title}
              </option>
            ))}
          </select>

          {avgScale !== null && (
            <div className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
              Scale trung bình: <strong className="text-indigo-700">{avgScale}</strong>
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={filtered.length === 0}
          onClick={handleExportCsv}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold transition whitespace-nowrap cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          Export CSV ({filtered.length})
        </button>
      </div>

      {/* Results Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-1">
            <div className="text-sm font-semibold text-slate-700">Chưa có kết quả thi nào</div>
            <p className="text-xs text-slate-500">
              Khi thí sinh Guest hoàn thành và nộp bài, bảng điểm tự động sẽ xuất hiện tại đây để
              theo dõi, chấm bài Writing và xuất CSV.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 whitespace-nowrap">
                  <th className="py-3 px-4">Mã bài / Lượt</th>
                  <th className="py-3 px-4">Thí sinh</th>
                  <th className="py-3 px-4">Đề thi</th>
                  <th className="py-3 px-4 text-right">Trắc nghiệm</th>
                  <th className="py-3 px-4 text-right">Scale</th>
                  <th className="py-3 px-4">Bài Writing</th>
                  <th className="py-3 px-4">Thời gian nộp</th>
                  <th className="py-3 px-4 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => {
                  const writingSummary = getWritingSummary(r);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                        <div className="font-semibold text-slate-700">{r.id}</div>
                        {r.attemptId && <div className="text-[11px] text-slate-400">{r.attemptId}</div>}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                        {r.guestName}
                      </td>
                      <td className="py-3 px-4 text-slate-700 max-w-xs truncate whitespace-nowrap">
                        {r.examTitle}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                        {r.score}/{r.maxScore}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-indigo-700">
                        {r.scale}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {!writingSummary ? (
                          <span className="text-slate-400">—</span>
                        ) : writingSummary.allGraded ? (
                          <span className="font-mono tabular-nums font-bold text-emerald-700">
                            Đã chấm ({writingSummary.totalScore}/{writingSummary.totalMax})
                          </span>
                        ) : (
                          <span className="font-semibold text-amber-700">
                            Chờ chấm ({writingSummary.graded}/{writingSummary.total})
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                        <div>{r.date}</div>
                        {r.isLate && (
                          <div className="font-sans font-semibold text-amber-700">Nộp muộn</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {writingSummary && (
                            <button
                              type="button"
                              data-testid={`grade-writing-btn-${r.id}`}
                              onClick={() => openGradingModal(r)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-xs font-semibold text-[#4338CA] transition cursor-pointer whitespace-nowrap"
                            >
                              <FilePenLine className="w-3.5 h-3.5" aria-hidden="true" />
                              {writingSummary.allGraded ? 'Sửa điểm Writing' : 'Chấm Writing'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onInspectReport(r)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition cursor-pointer whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            Xem
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Teacher Writing Grading Modal */}
      {gradingReport && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="writing-grading-modal-title"
          data-testid="writing-grading-modal"
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-3 sm:p-4"
        >
          <form
            onSubmit={handleSaveWritingGrades}
            className="bg-white text-[#14213D] rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-[#D5DDE7] overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-[#14213D] text-white flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2
                  id="writing-grading-modal-title"
                  className="font-display text-sm sm:text-base font-extrabold truncate"
                >
                  Chấm bài Writing — {gradingReport.guestName}
                </h2>
                <div className="text-[11px] font-mono tabular-nums text-slate-300 truncate">
                  {gradingReport.examTitle} · {gradingReport.id}
                  {gradingReport.attemptId ? ` · ${gradingReport.attemptId}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGradingReport(null)}
                aria-label="Đóng cửa sổ chấm bài"
                className="p-1 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {gradeError && (
                <div
                  role="alert"
                  className="bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-3.5 py-2.5 text-xs font-semibold"
                >
                  {gradeError}
                </div>
              )}

              {gradingReport.details
                .filter((d) => d.type === 'writing')
                .map((item) => {
                  const draft = draftGrades[item.questionId] || {
                    score: '',
                    maxScore: '15',
                    feedback: '',
                  };
                  return (
                    <div
                      key={item.questionId}
                      className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/50"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-display font-bold text-sm text-[#14213D]">
                          Câu {item.number} — {item.partTitle}
                        </div>
                        <span className="font-mono tabular-nums text-xs text-slate-600">
                          Độ dài: <strong>{item.wordCount ?? 0}</strong>
                          {item.minWords ? ` / tối thiểu ${item.minWords}` : ''} từ
                        </span>
                      </div>

                      <div className="bg-white border border-slate-200 rounded-lg p-3.5 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed max-h-56 overflow-y-auto">
                        {item.userAns}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="block space-y-1">
                          <span className="text-xs font-semibold text-slate-700">
                            Điểm giáo viên chấm
                          </span>
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            max={Number(draft.maxScore) || 100}
                            required
                            data-testid={`writing-score-input-${item.questionId}`}
                            value={draft.score}
                            onChange={(e) =>
                              setDraftGrades((prev) => ({
                                ...prev,
                                [item.questionId]: { ...draft, score: e.target.value },
                              }))
                            }
                            placeholder="VD: 12"
                            className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:border-[#4338CA] outline-none"
                          />
                        </label>

                        <label className="block space-y-1">
                          <span className="text-xs font-semibold text-slate-700">
                            Thang điểm tối đa
                          </span>
                          <input
                            type="number"
                            step="1"
                            min={1}
                            max={100}
                            required
                            data-testid={`writing-max-input-${item.questionId}`}
                            value={draft.maxScore}
                            onChange={(e) =>
                              setDraftGrades((prev) => ({
                                ...prev,
                                [item.questionId]: { ...draft, maxScore: e.target.value },
                              }))
                            }
                            className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:border-[#4338CA] outline-none"
                          />
                        </label>
                      </div>

                      <label className="block space-y-1">
                        <span className="text-xs font-semibold text-slate-700">
                          Nhận xét của giáo viên
                        </span>
                        <textarea
                          rows={3}
                          data-testid={`writing-feedback-input-${item.questionId}`}
                          value={draft.feedback}
                          onChange={(e) =>
                            setDraftGrades((prev) => ({
                              ...prev,
                              [item.questionId]: { ...draft, feedback: e.target.value },
                            }))
                          }
                          placeholder="Nhập nhận xét về nội dung, ngữ pháp, từ vựng và tổ chức bài viết..."
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:border-[#4338CA] outline-none resize-y"
                        />
                      </label>
                    </div>
                  );
                })}
            </div>

            <div className="px-5 py-3 bg-[#F8FAFC] border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setGradingReport(null)}
                disabled={savingGrades}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-display font-bold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingGrades}
                data-testid="save-writing-grades-btn"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4338CA] hover:bg-[#3730A3] disabled:opacity-50 text-white text-xs font-display font-bold cursor-pointer whitespace-nowrap"
              >
                {savingGrades ? 'Đang lưu...' : 'Lưu điểm & nhận xét'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
