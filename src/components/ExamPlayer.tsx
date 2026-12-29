import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Clock,
  Headphones,
  LayoutGrid,
  Loader2,
  LogOut,
  Menu,
  NotebookPen,
  Send,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type { ContrastTheme, Exam, FontScale, ScoreReport } from '../types/exam';
import {
  formatMinuteCountdown,
  getAdjacentExamStep,
  getAllQuestions,
} from '../utils/examLogic';
import { resolvePartAudioUrl } from '../utils/audioHelper';
import { startExamAttempt, submitExamAttempt } from '../services/portalApi';
import {
  clearExamDraft,
  getRemainingSec,
  loadExamDraft,
  saveExamDraft,
  type ExamDraft,
  type SavedNoteItem,
} from '../utils/examDraft';
import { APP_BADGE } from '../config/brand';
import { ListeningAudioBar } from './ListeningAudioBar';
import { PartRenderer } from './PartRenderer';

interface ExamPlayerProps {
  exam: Exam;
  guestName: string;
  initialPartIdx?: number;
  /** Keep unfinished work in this browser (off for admin previews) */
  saveDraft?: boolean;
  onSubmitComplete: (report: ScoreReport) => void;
  onExit: () => void;
}

const FONT_CLASS_MAP: Record<FontScale, string> = {
  sm: 'text-sm',
  base: 'text-base',
  lg: 'text-lg',
};

const THEME_CLASS_MAP: Record<ContrastTheme, string> = {
  default: 'portal-theme-default',
  inverted: 'portal-theme-inverted',
  'yellow-on-black': 'portal-theme-yellow-on-black',
};

function playSoundCheckTone(volume: number) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, ctx.currentTime);
    osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(Math.max(0.05, volume * 0.25), ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.46);
  } catch {
    // Ignore if blocked by autoplay policy
  }
}

export const ExamPlayer: React.FC<ExamPlayerProps> = ({
  exam,
  guestName,
  initialPartIdx = 0,
  saveDraft = false,
  onSubmitComplete,
  onExit,
}) => {
  const safeInitialPartIdx = Math.max(0, Math.min(initialPartIdx, Math.max(0, exam.parts.length - 1)));
  const allQuestions = useMemo(() => getAllQuestions(exam), [exam]);
  const [currentPartIdx, setCurrentPartIdx] = useState(safeInitialPartIdx);
  const [activeQuestionNumber, setActiveQuestionNumber] = useState<number | null>(
    exam.parts[safeInitialPartIdx]?.questions[0]?.number ?? null
  );
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [flagged, setFlagged] = useState<Record<string, boolean>>({});
  const [notesText, setNotesText] = useState('');
  const [savedQuotes, setSavedQuotes] = useState<SavedNoteItem[]>([]);
  const [showNotes, setShowNotes] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [paletteFilter, setPaletteFilter] = useState<'all' | 'unanswered' | 'flagged'>('all');

  // Accessibility & Exam Tools (tucked cleanly into ≡ Menu)
  const [fontScale, setFontScale] = useState<FontScale>('base');
  const [contrastTheme, setContrastTheme] = useState<ContrastTheme>('default');

  // Listening Sound Check & Audio state
  const [soundCheckPassed, setSoundCheckPassed] = useState(exam.skill !== 'listening');
  const [soundCheckTested, setSoundCheckTested] = useState(false);
  const [audioVolume, setAudioVolume] = useState(0.85);
  const [audioPlays, setAudioPlays] = useState<Record<number, number>>({});
  const [audioStopSignal, setAudioStopSignal] = useState(0);
  const [audioBanner, setAudioBanner] = useState<{
    tone: 'amber' | 'indigo';
    message: string;
  } | null>(null);

  // Unfinished work found in this browser; the candidate chooses whether to resume it
  const [pendingDraft, setPendingDraft] = useState<ExamDraft | null>(() =>
    saveDraft ? loadExamDraft(exam.id, guestName) : null
  );
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);
  const [draftSaveFailed, setDraftSaveFailed] = useState(false);
  const isRunning = soundCheckPassed && !pendingDraft;

  // Server-authoritative Attempt state
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  // Timer & Modals
  const totalSec = exam.durationMinutes * 60;
  const [timeRemainingSec, setTimeRemainingSec] = useState(totalSec);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [showExitModal, setShowExitModal] = useState(false);

  const answersRef = useRef(answers);
  answersRef.current = answers;
  const attemptIdRef = useRef<string | null>(attemptId);
  attemptIdRef.current = attemptId;
  const isSubmittingRef = useRef(false);
  const isSubmittedRef = useRef(false);

  const stopSpeech = () => {
    setAudioStopSignal((n) => n + 1);
  };

  useEffect(() => {
    if (isRunning) setStartedAtMs((prev) => prev ?? Date.now());
  }, [isRunning]);

  // Save after every change so a reload or crash loses nothing
  useEffect(() => {
    if (!saveDraft || !isRunning || startedAtMs === null || isSubmittedRef.current) return;
    const saved = saveExamDraft(exam.id, guestName, {
      attemptId,
      startedAtMs,
      savedAtMs: Date.now(),
      currentPartIdx,
      activeQuestionNumber,
      answers,
      flagged,
      notesText,
      savedQuotes,
      audioPlays,
    });
    setDraftSaveFailed(!saved);
  }, [
    saveDraft,
    isRunning,
    startedAtMs,
    exam.id,
    guestName,
    attemptId,
    currentPartIdx,
    activeQuestionNumber,
    answers,
    flagged,
    notesText,
    savedQuotes,
    audioPlays,
  ]);

  const handleResumeDraft = () => {
    if (!pendingDraft) return;
    const partIdx = exam.parts[pendingDraft.currentPartIdx] ? pendingDraft.currentPartIdx : 0;
    attemptIdRef.current = pendingDraft.attemptId;
    setAttemptId(pendingDraft.attemptId);
    setStartedAtMs(pendingDraft.startedAtMs);
    setTimeRemainingSec(getRemainingSec(pendingDraft.startedAtMs, exam.durationMinutes));
    setCurrentPartIdx(partIdx);
    setActiveQuestionNumber(
      pendingDraft.activeQuestionNumber ?? exam.parts[partIdx]?.questions[0]?.number ?? null
    );
    setAnswers(pendingDraft.answers);
    setFlagged(pendingDraft.flagged);
    setNotesText(pendingDraft.notesText);
    setSavedQuotes(pendingDraft.savedQuotes);
    setAudioPlays(pendingDraft.audioPlays);
    setPendingDraft(null);
  };

  const handleDiscardDraft = () => {
    clearExamDraft(exam.id, guestName);
    setPendingDraft(null);
  };

  // Register attempt start time on server as soon as candidate starts the exam
  useEffect(() => {
    if (!isRunning || attemptIdRef.current) return;
    let active = true;
    startExamAttempt(exam.id, guestName)
      .then((res) => {
        if (!active) return;
        attemptIdRef.current = res.attemptId;
        setAttemptId(res.attemptId);
      })
      .catch(() => {
        // Will retry transparently on submit if initial start call failed
      });
    return () => {
      active = false;
    };
  }, [isRunning, exam.id, guestName]);

  const executeServerSubmit = async () => {
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setSubmitError('');
    stopSpeech();

    try {
      let activeAttemptId = attemptIdRef.current;
      if (!activeAttemptId) {
        const started = await startExamAttempt(exam.id, guestName);
        activeAttemptId = started.attemptId;
        attemptIdRef.current = activeAttemptId;
        setAttemptId(activeAttemptId);
      }
      const report = await submitExamAttempt(activeAttemptId, answersRef.current);
      isSubmittedRef.current = true;
      if (saveDraft) clearExamDraft(exam.id, guestName);
      setShowSubmitModal(false);
      onSubmitComplete(report);
    } catch (err: unknown) {
      setShowSubmitModal(true);
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Không thể nộp bài lên máy chủ. Vui lòng thử lại.'
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    if (!isRunning || startedAtMs === null) return;
    // Derived from the start time, so background tabs and reloads cannot stretch the exam
    const tick = () => {
      const remaining = getRemainingSec(startedAtMs, exam.durationMinutes);
      setTimeRemainingSec(remaining);
      if (remaining <= 0) {
        window.clearInterval(interval);
        void executeServerSubmit();
      }
    };
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [isRunning, startedAtMs, exam.id, exam.durationMinutes, guestName]);

  const currentPart = exam.parts[currentPartIdx];

  const scrollToQuestion = (qNum: number) => {
    window.requestAnimationFrame(() => {
      const el = document.getElementById(`question-card-${qNum}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  };

  const handleSwitchPart = (idx: number, targetQuestionNum?: number) => {
    stopSpeech();
    setAudioBanner(null);
    setCurrentPartIdx(idx);
    const nextPart = exam.parts[idx];
    const nextQ = targetQuestionNum ?? nextPart?.questions[0]?.number ?? null;
    setActiveQuestionNumber(nextQ);
    if (nextQ !== null) {
      scrollToQuestion(nextQ);
    }
  };

  const handleAddSelectionNote = (quotedText: string) => {
    const clean = quotedText.trim();
    if (!clean) return;
    setSavedQuotes((prev) => [
      {
        id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        quote: clean,
        partNumber: currentPart.partNumber,
      },
      ...prev,
    ]);
    setShowNotes(true);
  };

  const handleTestSoundCheck = () => {
    playSoundCheckTone(audioVolume);
    setSoundCheckTested(true);
  };

  const handleConfirmSubmit = () => {
    void executeServerSubmit();
  };

  const answeredCount = allQuestions.filter((q) => Boolean((answers[q.id] || '').trim())).length;
  const flaggedCount = allQuestions.filter((q) => Boolean(flagged[q.id])).length;

  const rubricHeadline = useMemo(() => {
    if (!currentPart || currentPart.questions.length === 0) return currentPart?.title || '';
    if (currentPart.type === 'mcq_card_split') {
      const currentQ =
        currentPart.questions.find((q) => q.number === activeQuestionNumber) ||
        currentPart.questions[0];
      return `Question ${currentQ.number}`;
    }
    const first = currentPart.questions[0].number;
    const last = currentPart.questions[currentPart.questions.length - 1].number;
    return first === last ? `Question ${first}` : `Questions ${first}–${last}`;
  }, [currentPart, activeQuestionNumber]);

  const prevStepTarget = useMemo(
    () => getAdjacentExamStep(exam, currentPartIdx, activeQuestionNumber, 'prev'),
    [exam, currentPartIdx, activeQuestionNumber]
  );
  const nextStepTarget = useMemo(
    () => getAdjacentExamStep(exam, currentPartIdx, activeQuestionNumber, 'next'),
    [exam, currentPartIdx, activeQuestionNumber]
  );

  const handleStepNavigation = (target: { partIdx: number; questionNumber: number | null } | null) => {
    if (!target) return;
    if (target.partIdx !== currentPartIdx) {
      handleSwitchPart(target.partIdx, target.questionNumber ?? undefined);
    } else if (target.questionNumber !== null) {
      setActiveQuestionNumber(target.questionNumber);
      scrollToQuestion(target.questionNumber);
    }
  };

  if (pendingDraft) {
    const savedAnswerCount = allQuestions.filter((q) =>
      Boolean((pendingDraft.answers[q.id] || '').trim())
    ).length;
    const remainingSec = getRemainingSec(pendingDraft.startedAtMs, exam.durationMinutes);
    return (
      <div className="min-h-screen flex flex-col portal-canvas portal-theme-default">
        <div className="portal-ribbon shrink-0" />
        <main className="flex-1 flex items-center justify-center p-4">
          <div
            data-testid="resume-draft"
            className="portal-surface border rounded-xl max-w-md w-full p-6 portal-card space-y-5"
          >
            <div className="space-y-1.5">
              <h1 className="font-display text-lg font-extrabold">Bạn có bài đang làm dở</h1>
              <p className="text-sm">{exam.title}</p>
              <p className="text-sm portal-muted">
                Thí sinh {guestName}, bắt đầu lúc{' '}
                {new Date(pendingDraft.startedAtMs).toLocaleString('vi-VN')}. Đã trả lời{' '}
                {savedAnswerCount}/{allQuestions.length} câu.
              </p>
              <p className="text-sm font-semibold">
                {remainingSec > 0
                  ? `Thời gian còn lại: ${formatMinuteCountdown(remainingSec)}`
                  : 'Đã hết giờ. Nếu tiếp tục, bài đã lưu sẽ được nộp ngay.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={handleDiscardDraft}
                className="px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-display font-bold text-slate-700 cursor-pointer"
              >
                Xóa bài này và làm lại
              </button>
              <button
                type="button"
                onClick={handleResumeDraft}
                className="px-4 py-2 rounded-lg bg-[#4338CA] hover:bg-[#3730A3] text-white font-display font-bold text-xs cursor-pointer"
              >
                {remainingSec > 0 ? 'Tiếp tục làm bài' : 'Nộp bài đã lưu'}
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // Listening Sound Check Gate Screen
  if (exam.skill === 'listening' && !soundCheckPassed) {
    return (
      <div
        className={`min-h-screen flex flex-col portal-canvas ${THEME_CLASS_MAP[contrastTheme]} ${FONT_CLASS_MAP[fontScale]}`}
      >
        <div className="portal-ribbon shrink-0" />
        <header className="bg-[#14213D] text-white h-11 px-4 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="px-1.5 py-0.5 rounded bg-[#4338CA] font-display font-black text-[11px] shrink-0">
              {APP_BADGE}
            </span>
            <span className="font-display font-bold text-sm truncate">{exam.title}</span>
          </div>
          <button
            type="button"
            onClick={onExit}
            className="text-xs font-semibold text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            Quay lại
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <div className="portal-surface border rounded-xl max-w-md w-full p-6 portal-card space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-[#4338CA] text-white flex items-center justify-center shrink-0">
                <Headphones className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h1 className="font-display text-lg font-extrabold">Kiểm tra âm thanh</h1>
                <p className="text-xs portal-muted">Đeo tai nghe và nhấn kiểm tra trước khi bắt đầu</p>
              </div>
            </div>

            <div className="portal-subtle border rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-semibold">
                <label htmlFor="soundcheck-volume" className="flex items-center gap-1.5">
                  <Volume2 className="w-4 h-4 text-[#4338CA]" aria-hidden="true" />
                  Âm lượng
                </label>
                <span className="font-mono tabular-nums">{Math.round(audioVolume * 100)}%</span>
              </div>
              <input
                id="soundcheck-volume"
                type="range"
                min="0.1"
                max="1"
                step="0.05"
                value={audioVolume}
                onChange={(e) => setAudioVolume(parseFloat(e.target.value))}
                className="w-full accent-[#4338CA]"
              />
            </div>

            {soundCheckTested && (
              <div className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                Âm thanh kiểm tra đã phát. Nhấn &ldquo;Bắt đầu thi&rdquo; khi bạn nghe rõ.
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={handleTestSoundCheck}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-500 text-slate-950 font-display font-bold text-xs transition cursor-pointer whitespace-nowrap"
              >
                <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                Phát thử
              </button>
              <button
                type="button"
                onClick={() => {
                  stopSpeech();
                  setSoundCheckPassed(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4338CA] hover:bg-[#3730A3] text-white font-display font-bold text-xs transition cursor-pointer whitespace-nowrap"
              >
                Bắt đầu thi
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const playsUsed = currentPart ? audioPlays[currentPart.partNumber] || 0 : 0;
  const isFinalMinute = timeRemainingSec <= 60;

  return (
    <div
      data-testid="exam-player"
      data-contrast-theme={contrastTheme}
      data-font-scale={fontScale}
      className={`h-[100dvh] flex flex-col overflow-hidden portal-canvas ${THEME_CLASS_MAP[contrastTheme]} ${FONT_CLASS_MAP[fontScale]}`}
    >
      {/* 1. Minimalist Single-Row Top Bar (44px, never wraps on mobile) */}
      <header className="relative bg-[#14213D] text-white h-11 px-3 sm:px-4 flex items-center justify-between gap-2 shrink-0 border-b border-slate-800">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-1.5 py-0.5 rounded bg-[#4338CA] font-display font-black text-[11px] shrink-0">
            {APP_BADGE}
          </span>
          <span className="font-display font-bold text-xs sm:text-sm truncate">
            {exam.title}
          </span>
        </div>

        <div className="relative z-40 flex items-center gap-1.5 shrink-0">
          {/* Minute-Only Countdown Timer */}
          <div
            data-testid="portal-countdown"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded font-mono tabular-nums font-bold text-[11px] sm:text-xs whitespace-nowrap border ${
              isFinalMinute
                ? 'bg-rose-600 border-rose-400 text-white'
                : 'bg-slate-900/80 border-slate-700 text-amber-300'
            }`}
          >
            <Clock className="w-3 h-3 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
            <span>{formatMinuteCountdown(timeRemainingSec)}</span>
          </div>

          {/* Notes Toggle (compact icon on mobile, label on sm+) */}
          <button
            type="button"
            onClick={() => {
              setShowMenu(false);
              setShowNotes((v) => !v);
            }}
            aria-expanded={showNotes}
            aria-label="Show notes"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-semibold transition whitespace-nowrap cursor-pointer border ${
              showNotes
                ? 'bg-[#4338CA] border-indigo-400 text-white'
                : 'bg-white/10 hover:bg-white/15 border-white/15 text-slate-100'
            }`}
          >
            <NotebookPen className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Notes</span>
            {savedQuotes.length > 0 && (
              <span className="font-mono tabular-nums text-[10px]">{savedQuotes.length}</span>
            )}
          </button>

          {/* ≡ Options Menu (Font Size, Contrast, Exit) */}
          <button
            type="button"
            onClick={() => setShowMenu((v) => !v)}
            aria-expanded={showMenu}
            aria-label="Tùy chọn hiển thị và thoát"
            className={`inline-flex items-center justify-center w-8 h-7 rounded border transition cursor-pointer ${
              showMenu
                ? 'bg-[#4338CA] border-indigo-400 text-white'
                : 'bg-white/10 hover:bg-white/15 border-white/15 text-white'
            }`}
          >
            <Menu className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Floating Options Popover */}
        {showMenu && (
          <>
            <div
              aria-hidden="true"
              onClick={() => setShowMenu(false)}
              className="fixed inset-0 z-30"
            />
            <div
              role="menu"
              aria-label="Tùy chọn hiển thị phòng luyện tập"
              className="absolute right-3 top-12 z-50 w-64 bg-white text-slate-900 rounded-xl shadow-2xl border border-slate-200 p-3.5 space-y-3.5 text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <span className="font-display font-bold text-[#14213D] truncate">{guestName}</span>
                <button
                  type="button"
                  onClick={() => setShowMenu(false)}
                  aria-label="Đóng menu"
                  className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              {/* Font size */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500">Cỡ chữ (Text size)</div>
                <div role="group" aria-label="Điều chỉnh cỡ chữ" className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { key: 'sm', label: 'A-' },
                      { key: 'base', label: 'A' },
                      { key: 'lg', label: 'A+' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setFontScale(item.key)}
                      aria-pressed={fontScale === item.key}
                      className={`py-1.5 rounded-md border font-display font-bold transition cursor-pointer ${
                        fontScale === item.key
                          ? 'bg-[#4338CA] border-[#4338CA] text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 3 Contrast modes */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500">Tương phản (Contrast)</div>
                <div role="group" aria-label="Chế độ tương phản" className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { key: 'default', label: 'Sáng' },
                      { key: 'inverted', label: 'Đảo màu' },
                      { key: 'yellow-on-black', label: 'Vàng/Đen' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setContrastTheme(item.key)}
                      aria-pressed={contrastTheme === item.key}
                      className={`py-1.5 rounded-md border font-semibold transition cursor-pointer ${
                        contrastTheme === item.key
                          ? 'bg-[#14213D] border-[#14213D] text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    setShowSubmitModal(true);
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-display font-bold cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  Nộp bài ({answeredCount}/{allQuestions.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    setShowExitModal(true);
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 font-semibold cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  Thoát phòng thi
                </button>
              </div>
            </div>
          </>
        )}
      </header>

      {/* 2. Compact Rubric Strip */}
      <section
        id="rubric__top-level"
        aria-label="Hướng dẫn phần thi"
        className="portal-rubric-bar border-b px-3.5 sm:px-6 py-1.5 sm:py-2 flex flex-wrap items-center justify-between gap-2 shrink-0"
      >
        <div className="min-w-0 flex flex-col sm:flex-row sm:items-baseline sm:gap-2.5">
          <h1 className="font-display font-extrabold text-xs sm:text-sm leading-tight shrink-0">
            Part {currentPart.partNumber} · {rubricHeadline}
          </h1>
          <p className="text-[11px] sm:text-xs portal-muted leading-snug truncate">
            {currentPart.instruction}
          </p>
        </div>

        {/* Listening Audio Controller: Native <audio> OR server-side POST /api/tts (no client script) */}
        {(exam.skill === 'listening' ||
          currentPart.type === 'listening_mcq' ||
          currentPart.type === 'listening_form' ||
          Boolean(resolvePartAudioUrl(currentPart, exam)) ||
          Boolean(currentPart.hasAudio)) && (
          <ListeningAudioBar
            examId={exam.id}
            partNumber={currentPart.partNumber}
            nativeAudioUrl={resolvePartAudioUrl(currentPart, exam)}
            hasAudio={Boolean(
              currentPart.hasAudio ||
                resolvePartAudioUrl(currentPart, exam) ||
                currentPart.audioScript?.trim()
            )}
            audioVolume={audioVolume}
            onVolumeChange={setAudioVolume}
            playsUsed={playsUsed}
            onIncrementPlays={() =>
              setAudioPlays((prev) => ({
                ...prev,
                [currentPart.partNumber]: (prev[currentPart.partNumber] || 0) + 1,
              }))
            }
            stopSignal={audioStopSignal}
            onBannerChange={setAudioBanner}
          />
        )}
      </section>

      {draftSaveFailed && (
        <div role="alert" className="shrink-0 px-4 py-2 text-xs font-semibold bg-amber-100 text-amber-950">
          Trình duyệt không lưu tạm được bài làm. Đừng tải lại hoặc đóng trang trước khi nộp bài.
        </div>
      )}

      {audioBanner && (
        <div
          role="status"
          data-testid="listening-audio-banner"
          className={`px-3.5 sm:px-6 py-2 border-b text-xs font-semibold flex flex-wrap items-center justify-between gap-2 shrink-0 ${
            audioBanner.tone === 'indigo'
              ? 'bg-indigo-50 text-indigo-950 border-indigo-200'
              : 'bg-amber-100 text-amber-950 border-amber-300'
          }`}
        >
          <span className="leading-snug flex-1 min-w-[200px]">{audioBanner.message}</span>
          <button
            type="button"
            onClick={() => setAudioBanner(null)}
            aria-label="Đóng thông báo âm thanh"
            className="p-0.5 rounded hover:bg-black/10 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 3. Main Full-Bleed Workspace + Optional Notes Overlay/Sidebar */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <main className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <PartRenderer
            examId={exam.id}
            part={currentPart}
            answers={answers}
            flagged={flagged}
            activeQuestionNumber={activeQuestionNumber}
            onSelectAnswer={(qId, value) =>
              setAnswers((prev) => ({
                ...prev,
                [qId]: value,
              }))
            }
            onToggleFlag={(qId) =>
              setFlagged((prev) => ({
                ...prev,
                [qId]: !prev[qId],
              }))
            }
            onFocusQuestion={(qNum) => setActiveQuestionNumber(qNum)}
            onAddSelectionNote={handleAddSelectionNote}
          />
        </main>

        {/* Notes Sidebar (slides over on mobile, side-docked on md+) */}
        {showNotes && (
          <aside
            id="annotations-sidebar"
            aria-label="Hộp ghi chú nháp của thí sinh"
            className="absolute inset-y-0 right-0 z-20 w-72 max-w-[85vw] md:static md:w-72 border-l portal-surface flex flex-col shrink-0 shadow-xl md:shadow-none"
          >
            <div className="px-3.5 py-2.5 border-b portal-subtle flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-display font-bold text-xs">
                <NotebookPen className="w-3.5 h-3.5 text-[#4338CA]" aria-hidden="true" />
                <span>Notes</span>
              </div>
              <button
                type="button"
                onClick={() => setShowNotes(false)}
                aria-label="Hide notes"
                className="p-1 rounded hover:bg-slate-500/10 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-3 flex flex-col">
              {savedQuotes.length > 0 && (
                <div className="space-y-1.5">
                  {savedQuotes.map((item) => (
                    <div
                      key={item.id}
                      className="portal-subtle border rounded-md p-2 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] portal-muted">
                          Part {item.partNumber}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSavedQuotes((prev) => prev.filter((x) => x.id !== item.id))
                          }
                          aria-label="Xóa trích đoạn"
                          className="portal-muted hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>
                      <p className="italic leading-relaxed">&ldquo;{item.quote}&rdquo;</p>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                id="portal-notes-pad"
                value={notesText}
                onChange={(e) => setNotesText(e.target.value)}
                placeholder="Ghi chú nhanh từ khóa hoặc dàn ý..."
                className="portal-input flex-1 w-full min-h-[160px] border rounded-md p-2.5 text-xs leading-relaxed outline-none resize-none focus:border-[#4338CA]"
              />
            </div>
          </aside>
        )}
      </div>

      {/* 4. Minimalist Bottom Navigation Bar (Single 46px Row) */}
      <footer className="portal-dock border-t px-2 sm:px-4 h-12 flex items-center justify-between gap-2 shrink-0">
        {/* Mobile: Compact Part/Palette Pill + Active Part Questions Strip */}
        <div className="flex md:hidden items-center gap-1.5 flex-1 min-w-0">
          <button
            type="button"
            id="question-palette-button-mobile"
            onClick={() => setShowPalette(true)}
            aria-label={`Mở bảng tổng quan câu hỏi (${answeredCount}/${allQuestions.length})`}
            className="inline-flex items-center gap-1 px-2 h-8 rounded border portal-option text-[11px] font-display font-bold shrink-0 cursor-pointer whitespace-nowrap"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-[#4338CA]" aria-hidden="true" />
            <span>P{currentPart.partNumber}</span>
          </button>

          <nav
            aria-label="Câu hỏi phần hiện tại"
            className="flex items-center gap-1 overflow-x-auto py-0.5 flex-1"
          >
            {currentPart.questions.map((q) => {
              const isAnswered = Boolean((answers[q.id] || '').trim());
              const isFlagged = Boolean(flagged[q.id]);
              const isActive = activeQuestionNumber === q.number;

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => {
                    setActiveQuestionNumber(q.number);
                    scrollToQuestion(q.number);
                  }}
                  aria-label={`Câu ${q.number}`}
                  className={`relative w-7 h-7 rounded border font-mono tabular-nums text-[11px] font-bold shrink-0 flex items-center justify-center transition cursor-pointer overflow-hidden ${
                    isAnswered ? 'portal-subq-answered' : 'portal-subq'
                  } ${isActive ? 'portal-subq-active' : ''}`}
                >
                  {q.number}
                  {isFlagged && <span aria-hidden="true" className="portal-flag-corner" />}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Desktop (md+): Grouped Parts + Active Sub-Questions Strip */}
        <nav
          aria-label="Questions"
          className="hidden md:flex items-center gap-1.5 overflow-x-auto py-0.5 flex-1"
        >
          {exam.parts.map((p, idx) => {
            const isSelected = idx === currentPartIdx;
            const partAnswered = p.questions.filter((q) =>
              Boolean((answers[q.id] || '').trim())
            ).length;
            const partFlaggedCount = p.questions.filter((q) => Boolean(flagged[q.id])).length;
            const isAllAnswered = partAnswered === p.questions.length && p.questions.length > 0;

            return (
              <div
                key={p.partNumber}
                className={`flex items-center gap-1 rounded-md border px-1.5 py-0.5 shrink-0 transition ${
                  isSelected ? 'portal-part-group-selected' : 'border-transparent'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => handleSwitchPart(idx)}
                  className={`inline-flex items-baseline gap-1 px-1.5 py-0.5 rounded text-xs font-display font-bold transition whitespace-nowrap cursor-pointer ${
                    isSelected
                      ? 'portal-tab-active border-b-2 rounded-b-none'
                      : 'portal-part-pill'
                  }`}
                >
                  <span>Part {p.partNumber}</span>
                  {!isSelected && (
                    <span
                      className={`font-mono tabular-nums text-[11px] font-medium ${
                        isAllAnswered ? 'text-teal-600 font-bold' : 'opacity-70'
                      }`}
                    >
                      {partAnswered}/{p.questions.length}
                    </span>
                  )}
                  {!isSelected && partFlaggedCount > 0 && (
                    <span
                      aria-label={`${partFlaggedCount} câu đánh dấu`}
                      className="w-1.5 h-1.5 rounded-full bg-amber-400 inline-block"
                    />
                  )}
                </button>

                {isSelected && (
                  <div className="flex items-center gap-1 pl-0.5">
                    {p.questions.map((q) => {
                      const isAnswered = Boolean((answers[q.id] || '').trim());
                      const isFlagged = Boolean(flagged[q.id]);
                      const isActive = activeQuestionNumber === q.number;

                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => {
                            setActiveQuestionNumber(q.number);
                            scrollToQuestion(q.number);
                          }}
                          aria-label={`Câu ${q.number}${isAnswered ? ', đã trả lời' : ', chưa trả lời'}${
                            isFlagged ? ', đã đánh dấu' : ''
                          }`}
                          className={`relative w-7 h-7 rounded border font-mono tabular-nums text-[11px] font-bold shrink-0 flex items-center justify-center transition cursor-pointer overflow-hidden ${
                            isAnswered ? 'portal-subq-answered' : 'portal-subq'
                          } ${isActive ? 'portal-subq-active' : ''}`}
                        >
                          {q.number}
                          {isFlagged && <span aria-hidden="true" className="portal-flag-corner" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Right-Docked Compact Palette Trigger (Desktop) + Prev (←) / Next (→) / Deliver (✓) */}
        <div className="flex items-center gap-1 shrink-0 pl-1.5 border-l border-slate-300/50">
          <button
            type="button"
            id="question-palette-button"
            onClick={() => setShowPalette(true)}
            aria-label={`Mở bảng tổng quan câu hỏi (${answeredCount}/${allQuestions.length})`}
            title="Bảng tổng quan câu hỏi"
            className="hidden md:inline-flex items-center gap-1.5 px-2 h-8 rounded border portal-option text-xs font-mono tabular-nums font-bold transition whitespace-nowrap cursor-pointer mr-0.5"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-[#4338CA]" aria-hidden="true" />
            <span>
              {answeredCount}/{allQuestions.length}
            </span>
          </button>

          <button
            type="button"
            id="footer-nav-button-previous"
            disabled={!prevStepTarget}
            onClick={() => handleStepNavigation(prevStepTarget)}
            aria-label="Trước"
            title="Previous"
            className="inline-flex items-center justify-center w-8 h-8 rounded border portal-option disabled:opacity-35 transition cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            id="footer-nav-button-next"
            disabled={!nextStepTarget}
            onClick={() => handleStepNavigation(nextStepTarget)}
            aria-label="Tiếp"
            title="Next"
            className="inline-flex items-center justify-center w-8 h-8 rounded portal-btn-primary disabled:opacity-35 transition cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            id="deliver-button"
            onClick={() => setShowSubmitModal(true)}
            aria-label="Xem lại và nộp bài"
            title="Review & Submit"
            className="inline-flex items-center justify-center w-8 h-8 rounded bg-teal-600 hover:bg-teal-700 text-white transition cursor-pointer ml-0.5"
          >
            <Check className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
          </button>
        </div>
      </footer>

      {/* In-App Submit Confirmation Modal */}
      {showSubmitModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-dialog-title"
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
        >
          <div className="bg-white text-slate-900 rounded-xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-indigo-50 text-[#4338CA] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="space-y-0.5">
                <h2 id="submit-dialog-title" className="font-display text-base font-extrabold">
                  Xác nhận nộp bài thi
                </h2>
                <p className="text-xs text-slate-600">
                  Hệ thống sẽ chấm điểm tự động trên máy chủ và hiển thị Báo cáo kết quả chi tiết.
                </p>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 grid grid-cols-3 gap-2 text-center">
              <div>
                <div className="font-mono tabular-nums text-base font-bold text-[#4338CA]">
                  {answeredCount}/{allQuestions.length}
                </div>
                <div className="text-[11px] text-slate-500">Đã làm</div>
              </div>
              <div>
                <div className="font-mono tabular-nums text-base font-bold text-amber-600">
                  {allQuestions.length - answeredCount}
                </div>
                <div className="text-[11px] text-slate-500">Chưa làm</div>
              </div>
              <div>
                <div className="font-mono tabular-nums text-base font-bold text-slate-700">
                  {flaggedCount}
                </div>
                <div className="text-[11px] text-slate-500">Đánh dấu</div>
              </div>
            </div>

            {submitError && (
              <div
                role="alert"
                className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700"
              >
                {submitError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setSubmitError('');
                  setShowSubmitModal(false);
                }}
                className="px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-xs font-display font-bold text-slate-700 cursor-pointer"
              >
                Làm tiếp
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleConfirmSubmit}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-display font-bold cursor-pointer"
              >
                {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                {isSubmitting ? 'Đang chấm bài...' : 'Nộp bài ngay'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-App Exit Confirmation Modal */}
      {showExitModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="exit-dialog-title"
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
        >
          <div className="bg-white text-slate-900 rounded-xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4">
            <div className="space-y-1">
              <h2 id="exit-dialog-title" className="font-display text-base font-extrabold">
                Thoát khỏi phòng thi?
              </h2>
              <p className="text-xs text-slate-600">
                {saveDraft && !draftSaveFailed
                  ? `Bài làm (${answeredCount}/${allQuestions.length} câu) được giữ trên máy này trong 24 giờ. Đồng hồ vẫn chạy; để làm tiếp, hãy nhập đúng họ tên và mở lại đề.`
                  : `Bài làm hiện tại (${answeredCount}/${allQuestions.length} câu) sẽ không được lưu nếu bạn thoát ngay.`}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowExitModal(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-display font-bold text-slate-700 cursor-pointer"
              >
                Ở lại
              </button>
              <button
                type="button"
                onClick={() => {
                  stopSpeech();
                  setShowExitModal(false);
                  onExit();
                }}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-display font-bold cursor-pointer"
              >
                Thoát
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Question Overview Palette Modal */}
      {showPalette && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="palette-dialog-title"
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-3 sm:p-4"
        >
          <div className="bg-white text-slate-900 rounded-xl max-w-xl w-full max-h-[85vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 bg-[#14213D] text-white flex items-center justify-between gap-3 shrink-0">
              <div className="space-y-0.5">
                <h2 id="palette-dialog-title" className="font-display text-sm font-extrabold">
                  Bảng câu hỏi ({answeredCount}/{allQuestions.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowPalette(false)}
                aria-label="Đóng bảng câu hỏi"
                className="p-1 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Filter Tabs */}
            <div className="px-4 py-2 bg-[#F8FAFC] border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div
                role="tablist"
                aria-label="Lọc câu hỏi"
                className="inline-flex items-center bg-white border border-slate-200 rounded-md p-0.5 gap-0.5"
              >
                {(
                  [
                    { key: 'all', label: `Tất cả (${allQuestions.length})` },
                    {
                      key: 'unanswered',
                      label: `Chưa làm (${allQuestions.length - answeredCount})`,
                    },
                    { key: 'flagged', label: `Flag (${flaggedCount})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={paletteFilter === tab.key}
                    onClick={() => setPaletteFilter(tab.key)}
                    className={`px-2.5 py-1 rounded text-[11px] font-display font-bold transition whitespace-nowrap cursor-pointer ${
                      paletteFilter === tab.key
                        ? 'bg-[#4338CA] text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Part-grouped Question Grid */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {exam.parts.map((part, pIdx) => {
                const matchingQs = part.questions.filter((q) => {
                  const isAns = Boolean((answers[q.id] || '').trim());
                  const isFlag = Boolean(flagged[q.id]);
                  if (paletteFilter === 'unanswered') return !isAns;
                  if (paletteFilter === 'flagged') return isFlag;
                  return true;
                });

                if (matchingQs.length === 0) return null;

                return (
                  <div key={part.partNumber} className="space-y-2">
                    <div className="flex items-baseline justify-between gap-2 border-b border-slate-100 pb-1">
                      <div className="text-xs font-display font-bold text-[#14213D]">
                        {/^part\s+\d+/i.test(part.title.trim())
                          ? part.title
                          : `Part ${part.partNumber}: ${part.title}`}
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {
                          part.questions.filter((q) => Boolean((answers[q.id] || '').trim()))
                            .length
                        }
                        /{part.questions.length}
                      </span>
                    </div>

                    <div className="grid grid-cols-6 sm:grid-cols-10 gap-1.5">
                      {matchingQs.map((q) => {
                        const isAns = Boolean((answers[q.id] || '').trim());
                        const isFlag = Boolean(flagged[q.id]);
                        const isCur = pIdx === currentPartIdx && activeQuestionNumber === q.number;

                        return (
                          <button
                            key={q.id}
                            type="button"
                            onClick={() => {
                              setShowPalette(false);
                              handleSwitchPart(pIdx, q.number);
                            }}
                            className={`relative h-8 rounded border font-mono tabular-nums text-xs font-bold flex items-center justify-center transition cursor-pointer overflow-hidden ${
                              isAns
                                ? 'bg-[#14213D] border-[#14213D] text-white'
                                : 'bg-white border-slate-300 text-slate-800 hover:border-[#4338CA]'
                            } ${isCur ? 'ring-2 ring-[#4338CA] ring-offset-1' : ''}`}
                          >
                            {q.number}
                            {isFlag && <span aria-hidden="true" className="portal-flag-corner" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {paletteFilter === 'unanswered' && answeredCount === allQuestions.length && (
                <div className="text-center py-6 text-xs font-semibold text-emerald-700">
                  Đã hoàn thành toàn bộ {allQuestions.length} câu hỏi!
                </div>
              )}
              {paletteFilter === 'flagged' && flaggedCount === 0 && (
                <div className="text-center py-6 text-xs text-slate-500">
                  Chưa có câu hỏi nào được đánh dấu (Flag).
                </div>
              )}
            </div>

            <div className="px-4 py-2.5 bg-[#F8FAFC] border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowPalette(false)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-display font-bold text-slate-700 cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPalette(false);
                  setShowSubmitModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-display font-bold cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                Nộp bài
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
