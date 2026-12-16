import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Exam } from '../types/exam';
import {
  findUnconfirmedAiQuestions,
  getAllQuestions,
  validateImportedExams,
} from '../utils/examLogic';

interface AdminExamsTabProps {
  exams: Exam[];
  onImportExams: (exams: Exam[]) => Promise<void>;
  onDeleteExam: (examId: string) => Promise<void>;
  onPreviewExam: (examId: string) => void;
  onEditExam: (exam: Exam) => void;
  onCreateNewExam: () => void;
}

function downloadJsonFile(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const AdminExamsTab: React.FC<AdminExamsTabProps> = ({
  exams,
  onImportExams,
  onDeleteExam,
  onPreviewExam,
  onEditExam,
  onCreateNewExam,
}) => {
  const importRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [skillFilter, setSkillFilter] = useState<'all' | 'reading_writing' | 'listening'>('all');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = exams.filter((ex) => {
    const matchSkill = skillFilter === 'all' || ex.skill === skillFilter;
    const matchQuery =
      !query.trim() ||
      ex.title.toLowerCase().includes(query.toLowerCase()) ||
      ex.id.toLowerCase().includes(query.toLowerCase());
    return matchSkill && matchQuery;
  });

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setFeedback(null);

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const validation = validateImportedExams(parsed);
      if (!validation.ok) {
        setFeedback({ type: 'error', text: validation.error });
        return;
      }
      await onImportExams(validation.exams);
      setFeedback({
        type: 'success',
        text: `Đã nhập thành công ${validation.exams.length} bộ đề từ tệp ${file.name}.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? `Lỗi đọc tệp JSON: ${err.message}`
            : 'Tệp JSON không đúng định dạng.',
      });
    }
  };

  const handleConfirmDelete = async (examId: string) => {
    setFeedback(null);
    try {
      await onDeleteExam(examId);
      setConfirmDeleteId(null);
      setFeedback({ type: 'success', text: 'Đã xóa đề thi khỏi kho lưu trữ.' });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể xóa đề thi.',
      });
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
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
              placeholder="Tìm tên đề hoặc mã đề..."
              aria-label="Tìm kiếm đề thi"
              className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg outline-none focus:border-indigo-600"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
            {(
              [
                { id: 'all', label: 'Tất cả' },
                { id: 'reading_writing', label: 'Reading & Writing' },
                { id: 'listening', label: 'Listening' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSkillFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md font-semibold transition whitespace-nowrap cursor-pointer ${
                  skillFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onCreateNewExam}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-display font-bold transition whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Tạo đề thủ công
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            Import JSON
          </button>
          <button
            type="button"
            onClick={() =>
              downloadJsonFile(
                exams,
                `digital-exam-portal-bank-${new Date().toISOString().slice(0, 10)}.json`
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export tất cả JSON
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl px-4 py-3 text-sm flex items-center gap-2 border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Exam Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Không tìm thấy bộ đề nào khớp với bộ lọc hiện tại.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((ex) => {
              const qCount = getAllQuestions(ex).length;
              const isBuiltin = ex.source === 'builtin';
              const isDraft = ex.status === 'draft';
              const unconfirmedCount = findUnconfirmedAiQuestions(ex).length;
              return (
                <div
                  key={ex.id}
                  className="p-4 sm:px-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50/70 transition"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900 truncate">{ex.title}</span>
                      <span
                        className={`text-[11px] font-display font-bold px-2 py-0.5 rounded border ${
                          isDraft
                            ? 'bg-amber-50 border-amber-300 text-amber-900'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        }`}
                      >
                        {isDraft ? 'Bản nháp' : 'Đã phát hành'}
                      </span>
                      {unconfirmedCount > 0 && (
                        <span className="text-[11px] font-semibold text-amber-800">
                          · {unconfirmedCount} câu AI chờ xác nhận
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                      <span>{ex.skill === 'listening' ? 'Listening' : 'Reading & Writing'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{ex.parts.length} Parts</span>
                      <span aria-hidden="true">·</span>
                      <span>{qCount} câu</span>
                      <span aria-hidden="true">·</span>
                      <span>{ex.durationMinutes} phút</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-sans">
                        {isBuiltin
                          ? 'Đề mẫu tích hợp'
                          : ex.source === 'scanned'
                            ? `Scan AI (${Math.round((ex.overallConfidence ?? 0.9) * 100)}%)`
                            : ex.source === 'manual'
                              ? 'Soạn thủ công'
                              : 'Import JSON'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPreviewExam(ex.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition whitespace-nowrap cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      Thi thử
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditExam(ex)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-[#4338CA] text-xs font-semibold transition whitespace-nowrap cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                      Chỉnh sửa
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadJsonFile(ex, `${ex.id}.json`)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition whitespace-nowrap cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      Export JSON
                    </button>
                    {!isBuiltin && (
                      <>
                        {confirmDeleteId === ex.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleConfirmDelete(ex.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                            >
                              Xác nhận xóa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-600 cursor-pointer"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(ex.id)}
                            aria-label={`Xóa đề ${ex.title}`}
                            className="p-1.5 rounded-lg border border-slate-300 text-slate-500 hover:text-rose-600 hover:border-rose-300 transition cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
