import React, { useMemo, useState } from 'react';
import { Download, Eye, Search } from 'lucide-react';
import type { ScoreReport } from '../types/exam';
import { resultsToCsv } from '../utils/examLogic';

interface AdminResultsTabProps {
  results: ScoreReport[];
  onInspectReport: (report: ScoreReport) => void;
}

export const AdminResultsTab: React.FC<AdminResultsTabProps> = ({
  results,
  onInspectReport,
}) => {
  const [query, setQuery] = useState('');
  const [examFilter, setExamFilter] = useState('all');

  const uniqueExams = useMemo(
    () => Array.from(new Set(results.map((r) => r.examTitle))),
    [results]
  );

  const filtered = results.filter((r) => {
    const matchExam = examFilter === 'all' || r.examTitle === examFilter;
    const matchQuery =
      !query.trim() ||
      r.guestName.toLowerCase().includes(query.toLowerCase()) ||
      r.id.toLowerCase().includes(query.toLowerCase()) ||
      r.examTitle.toLowerCase().includes(query.toLowerCase());
    return matchExam && matchQuery;
  });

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
              placeholder="Tìm tên thí sinh hoặc mã bài..."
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
              theo dõi và xuất CSV.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 whitespace-nowrap">
                  <th className="py-3 px-4">Mã bài</th>
                  <th className="py-3 px-4">Thí sinh</th>
                  <th className="py-3 px-4">Đề thi</th>
                  <th className="py-3 px-4 text-right">Điểm khách quan</th>
                  <th className="py-3 px-4 text-right">Thang điểm</th>
                  <th className="py-3 px-4">Xếp loại</th>
                  <th className="py-3 px-4">Thời gian nộp</th>
                  <th className="py-3 px-4 text-right">Chi tiết</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                      {r.id}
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
                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                      {r.cefr}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                      <div>{r.date}</div>
                      {r.isLate && (
                        <div className="font-sans font-semibold text-amber-700">Nộp muộn</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onInspectReport(r)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition cursor-pointer whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        Xem
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
