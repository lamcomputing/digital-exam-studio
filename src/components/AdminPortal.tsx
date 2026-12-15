import React, { useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  FilePenLine,
  FolderKanban,
  LogOut,
  ScanLine,
  X,
} from 'lucide-react';
import type { Exam, ScoreReport } from '../types/exam';
import { cloneExamForManualEdit, createBlankExam } from '../utils/examTemplates';
import { AdminScanTab } from './AdminScanTab';
import { AdminExamBuilder } from './AdminExamBuilder';
import { AdminExamsTab } from './AdminExamsTab';
import { AdminResultsTab } from './AdminResultsTab';
import { APP_ADMIN_TITLE, APP_BADGE } from '../config/brand';

interface AdminPortalProps {
  adminName: string;
  exams: Exam[];
  results: ScoreReport[];
  onPublishExam: (exam: Exam) => Promise<void>;
  onImportExams: (exams: Exam[]) => Promise<void>;
  onDeleteExam: (examId: string) => Promise<void>;
  onPreviewExam: (examId: string) => void;
  onInspectReport: (report: ScoreReport) => void;
  onSwitchRole: () => void;
}

type AdminTab = 'scan' | 'builder' | 'exams' | 'results';

export const AdminPortal: React.FC<AdminPortalProps> = ({
  adminName,
  exams,
  results,
  onPublishExam,
  onImportExams,
  onDeleteExam,
  onPreviewExam,
  onInspectReport,
  onSwitchRole,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('scan');
  const [editingExam, setEditingExam] = useState<Exam | null>(null);
  const [publishedBanner, setPublishedBanner] = useState<string>('');

  const handlePublishAndSwitch = async (exam: Exam) => {
    await onPublishExam(exam);
    setPublishedBanner(`Đã lưu thành công bộ đề "${exam.title}" vào Kho đề Digital.`);
    setEditingExam(null);
    setActiveTab('exams');
  };

  const handleEditExam = (exam: Exam) => {
    setEditingExam(cloneExamForManualEdit(exam));
    setActiveTab('builder');
  };

  const handleCreateNewExam = () => {
    setEditingExam(createBlankExam('reading_writing'));
    setActiveTab('builder');
  };

  const handleOpenScannedInBuilder = (exam: Exam) => {
    setEditingExam(exam);
    setActiveTab('builder');
  };

  const avgScale =
    results.length > 0
      ? Math.round(results.reduce((acc, r) => acc + r.scale, 0) / results.length)
      : null;
  const passCount = results.filter((r) => r.scale >= 120).length;
  const passRate = results.length > 0 ? Math.round((passCount / results.length) * 100) : null;

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-[#14213D] flex flex-col">
      <div className="inspera-ribbon shrink-0" />

      {/* Slim Admin Header (44px) */}
      <header className="bg-[#14213D] text-white h-11 px-4 sm:px-6 flex items-center justify-between gap-3 border-b border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-6 h-6 rounded bg-[#4338CA] flex items-center justify-center font-display font-black text-[11px] shrink-0">
            {APP_BADGE}
          </div>
          <span className="font-display font-bold text-sm tracking-tight truncate">
            {APP_ADMIN_TITLE}
          </span>
          <span className="hidden md:inline text-slate-500" aria-hidden="true">
            ·
          </span>
          <span className="hidden md:inline text-xs text-slate-300 truncate">{adminName}</span>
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

      {/* Compact Inspera Module Navigation Bar */}
      <nav
        aria-label="Chức năng quản trị Admin"
        className="bg-white border-b border-[#D5DDE7] px-3 sm:px-6 flex items-center justify-between sm:justify-start gap-2 sm:gap-5 overflow-x-auto"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'scan'}
          onClick={() => setActiveTab('scan')}
          className={`inline-flex items-center gap-1.5 py-2.5 border-b-2 text-[11px] sm:text-sm font-display font-bold transition whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'scan'
              ? 'border-[#4338CA] text-[#4338CA]'
              : 'border-transparent text-[#52627A] hover:text-[#14213D]'
          }`}
        >
          <ScanLine className="hidden sm:inline w-3.5 h-3.5" aria-hidden="true" />
          <span>Scan PDF/Ảnh</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'builder'}
          onClick={() => setActiveTab('builder')}
          className={`inline-flex items-center gap-1.5 py-2.5 border-b-2 text-[11px] sm:text-sm font-display font-bold transition whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'builder'
              ? 'border-[#4338CA] text-[#4338CA]'
              : 'border-transparent text-[#52627A] hover:text-[#14213D]'
          }`}
        >
          <FilePenLine className="hidden sm:inline w-3.5 h-3.5" aria-hidden="true" />
          <span>Soạn &amp; Sửa đề</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'exams'}
          onClick={() => setActiveTab('exams')}
          className={`inline-flex items-center gap-1.5 py-2.5 border-b-2 text-[11px] sm:text-sm font-display font-bold transition whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'exams'
              ? 'border-[#4338CA] text-[#4338CA]'
              : 'border-transparent text-[#52627A] hover:text-[#14213D]'
          }`}
        >
          <FolderKanban className="hidden sm:inline w-3.5 h-3.5" aria-hidden="true" />
          <span>Kho đề ({exams.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'results'}
          onClick={() => setActiveTab('results')}
          className={`inline-flex items-center gap-1.5 py-2.5 border-b-2 text-[11px] sm:text-sm font-display font-bold transition whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'results'
              ? 'border-[#4338CA] text-[#4338CA]'
              : 'border-transparent text-[#52627A] hover:text-[#14213D]'
          }`}
        >
          <BarChart3 className="hidden sm:inline w-3.5 h-3.5" aria-hidden="true" />
          <span>Kết quả ({results.length})</span>
        </button>
      </nav>

      {/* Main Workspace with Enterprise Overview Strip (hidden in full-width Exam Studio) */}
      <main
        className={`${
          activeTab === 'builder' ? 'max-w-[1440px]' : 'max-w-7xl'
        } w-full mx-auto px-3 sm:px-6 py-3 sm:py-4 space-y-3 sm:space-y-4 flex-1`}
      >
        {/* Clean 4-Metric Inspera KPI Strip */}
        {activeTab !== 'builder' && (
          <section
            aria-label="Tổng quan hệ thống thi"
            className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4"
          >
            <div className="bg-white border border-[#D5DDE7] rounded-lg px-3 py-2.5 sm:px-4 sm:py-3.5">
              <div className="text-[11px] sm:text-xs font-semibold text-[#52627A]">Kho đề Digital</div>
              <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#14213D] mt-0.5">
                {exams.length}
              </div>
            </div>
            <div className="bg-white border border-[#D5DDE7] rounded-lg px-3 py-2.5 sm:px-4 sm:py-3.5">
              <div className="text-[11px] sm:text-xs font-semibold text-[#52627A]">Lượt thí sinh đã nộp</div>
              <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#14213D] mt-0.5">
                {results.length}
              </div>
            </div>
            <div className="bg-white border border-[#D5DDE7] rounded-lg px-3 py-2.5 sm:px-4 sm:py-3.5">
              <div className="text-[11px] sm:text-xs font-semibold text-[#52627A]">Cambridge Scale TB</div>
              <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#4338CA] mt-0.5">
                {avgScale !== null ? avgScale : '—'}
              </div>
            </div>
            <div className="bg-white border border-[#D5DDE7] rounded-lg px-3 py-2.5 sm:px-4 sm:py-3.5">
              <div className="text-[11px] sm:text-xs font-semibold text-[#52627A]">Tỷ lệ đạt A2 (≥120)</div>
              <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#0F766E] mt-0.5">
                {passRate !== null ? `${passRate}%` : '—'}
              </div>
            </div>
          </section>
        )}

        {publishedBanner && (
          <div
            role="status"
            className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-4 py-3 text-sm flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>{publishedBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setPublishedBanner('')}
              aria-label="Đóng thông báo"
              className="p-1 rounded hover:bg-emerald-100 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {activeTab === 'scan' && (
          <AdminScanTab
            onPublishExam={handlePublishAndSwitch}
            onOpenInBuilder={handleOpenScannedInBuilder}
          />
        )}
        {activeTab === 'builder' && (
          <AdminExamBuilder
            initialExam={editingExam}
            availableExams={exams}
            onSaveExam={handlePublishAndSwitch}
            onCancel={() => {
              setEditingExam(null);
              setActiveTab('exams');
            }}
          />
        )}
        {activeTab === 'exams' && (
          <AdminExamsTab
            exams={exams}
            onImportExams={onImportExams}
            onDeleteExam={onDeleteExam}
            onPreviewExam={onPreviewExam}
            onEditExam={handleEditExam}
            onCreateNewExam={handleCreateNewExam}
          />
        )}
        {activeTab === 'results' && (
          <AdminResultsTab results={results} onInspectReport={onInspectReport} />
        )}
      </main>
    </div>
  );
};
