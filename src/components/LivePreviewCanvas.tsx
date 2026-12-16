import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Columns2,
  Copy,
  Crop,
  GripVertical,
  Image as ImageIcon,
  Play,
  Plus,
  Rows3,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { resolveQuestionAnswerSource } from '../utils/examLogic';
import type {
  Exam,
  ExamPart,
  ExamQuestion,
  FreeFormBlock,
  FreeFormBlockType,
  FreeFormLayout,
  FreeFormQuestionKind,
} from '../types/exam';
import { AudioSourceEditor } from './AudioSourceEditor';
import { StoryPicturesSvg } from './StoryPicturesSvg';
import { APP_BADGE } from '../config/brand';

export type BuilderCropTarget =
  | { kind: 'question'; partIdx: number; qIdx: number; label: string }
  | { kind: 'story_add'; partIdx: number; label: string }
  | { kind: 'story_replace'; partIdx: number; imgIdx: number; label: string }
  | { kind: 'freeform_block'; partIdx: number; blockId: string; label: string };

export const DRAG_NEW_BLOCK_MIME = 'application/x-portal-new-block';
export const DRAG_MOVE_BLOCK_MIME = 'application/x-portal-move-block';
export const DRAG_MOVE_QUESTION_MIME = 'application/x-portal-move-question';

export interface DragNewBlockPayload {
  blockType: FreeFormBlockType;
  questionKind?: FreeFormQuestionKind;
}

interface LivePreviewCanvasProps {
  exam: Exam;
  partIdx: number;
  activeQIdx: number;
  onSelectPartAndQuestion: (pIdx: number, qIdx?: number) => void;
  onUpdateExamMeta: (patch: Partial<Exam>) => void;
  onUpdatePart: (partIdx: number, updater: (p: ExamPart) => ExamPart) => void;
  onUpdateQuestion: (
    partIdx: number,
    qIdx: number,
    updater: (q: ExamQuestion) => ExamQuestion
  ) => void;
  onDuplicateQuestion: (partIdx: number, qIdx: number) => void;
  onDeleteQuestion: (partIdx: number, qIdx: number) => void;
  onReorderQuestions: (partIdx: number, fromQIdx: number, toQIdx: number) => void;
  onInsertFreeFormBlock: (
    partIdx: number,
    blockType: FreeFormBlockType,
    questionKind?: FreeFormQuestionKind,
    insertAtIndex?: number
  ) => void;
  onRemoveFreeFormBlock: (partIdx: number, blockId: string) => void;
  onReorderFreeFormBlocks: (partIdx: number, fromBlockIdx: number, toBlockIdx: number) => void;
  onDirectImageUpload: (target: BuilderCropTarget) => void;
  onStartPaperCrop: (target: BuilderCropTarget) => void;
  isAuditioningTts: boolean;
  onAuditionTts: (script: string) => void;
  uploadingAudioKey: string | null;
  onUploadAudio: (
    targetKey: string,
    file: File,
    onDone: (url: string) => void
  ) => Promise<void>;
}

const NEXT_OPTION_KEYS = ['A', 'B', 'C', 'D', 'E', 'F'];

const QUESTION_KIND_LABEL: Record<FreeFormQuestionKind, string> = {
  mcq: 'Trắc nghiệm',
  true_false: 'Đúng / Sai',
  short_answer: 'Điền từ ngắn',
  essay: 'Tự luận / Writing',
};

export const LivePreviewCanvas: React.FC<LivePreviewCanvasProps> = ({
  exam,
  partIdx,
  activeQIdx,
  onSelectPartAndQuestion,
  onUpdateExamMeta,
  onUpdatePart,
  onUpdateQuestion,
  onDuplicateQuestion,
  onDeleteQuestion,
  onReorderQuestions,
  onInsertFreeFormBlock,
  onRemoveFreeFormBlock,
  onReorderFreeFormBlocks,
  onDirectImageUpload,
  onStartPaperCrop,
  isAuditioningTts,
  onAuditionTts,
  uploadingAudioKey,
  onUploadAudio,
}) => {
  const part = exam.parts[partIdx];
  const [fillTagDrafts, setFillTagDrafts] = useState<Record<string, string>>({});
  const [openExpIds, setOpenExpIds] = useState<Record<string, boolean>>({});
  const [dragOverQIdx, setDragOverQIdx] = useState<number | null>(null);
  const [dragOverBlockId, setDragOverBlockId] = useState<string | null>(null);
  const [isCanvasDropActive, setIsCanvasDropActive] = useState<boolean>(false);

  if (!part) return null;

  const safeQIdx = Math.min(activeQIdx, Math.max(0, part.questions.length - 1));
  const activeQ = part.questions[safeQIdx];

  const handleAddFillTag = (qIdx: number, q: ExamQuestion) => {
    const raw = (fillTagDrafts[q.id] || '').trim();
    if (!raw) return;
    const pieces = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    onUpdateQuestion(partIdx, qIdx, (curr) => {
      const existing = curr.correctList || [];
      const merged = [...existing];
      pieces.forEach((piece) => {
        if (!merged.some((e) => e.toLowerCase() === piece.toLowerCase())) {
          merged.push(piece);
        }
      });
      return { ...curr, correctList: merged, answerSource: 'admin_confirmed' };
    });
    setFillTagDrafts((prev) => ({ ...prev, [q.id]: '' }));
  };

  const handleChangeFreeFormQuestionKind = (
    qIdx: number,
    nextKind: FreeFormQuestionKind
  ) => {
    onUpdateQuestion(partIdx, qIdx, (curr) => {
      if (nextKind === 'true_false') {
        return {
          ...curr,
          questionKind: 'true_false',
          options: [
            { key: 'T', text: 'True' },
            { key: 'F', text: 'False' },
          ],
          correct: 'T',
          correctList: undefined,
        };
      }
      if (nextKind === 'short_answer') {
        return {
          ...curr,
          questionKind: 'short_answer',
          options: undefined,
          correct: undefined,
          correctList: curr.correctList?.length ? curr.correctList : ['answer'],
        };
      }
      if (nextKind === 'essay') {
        return {
          ...curr,
          questionKind: 'essay',
          options: undefined,
          correct: undefined,
          correctList: undefined,
          minWords: curr.minWords ?? 30,
          maxChars: curr.maxChars ?? 10000,
        };
      }
      return {
        ...curr,
        questionKind: 'mcq',
        options:
          curr.options && curr.options.length >= 2 && curr.options[0].key !== 'T'
            ? curr.options
            : [
                { key: 'A', text: 'Option 1' },
                { key: 'B', text: 'Option 2' },
                { key: 'C', text: 'Option 3' },
              ],
        correct: 'A',
        correctList: undefined,
      };
    });
  };

  // --- Shared Inline WYSIWYG Question Editor Card ---
  const renderInlineQuestion = (
    q: ExamQuestion,
    qIdx: number,
    options?: {
      draggable?: boolean;
      hidePrompt?: boolean;
      isFreeForm?: boolean;
      onRemoveBlock?: () => void;
    }
  ) => {
    const isSelected = qIdx === safeQIdx;
    const isMcq =
      part.type === 'mcq_card_split' ||
      part.type === 'split_mcq' ||
      part.type === 'split_cloze_mcq' ||
      part.type === 'listening_mcq' ||
      (part.type === 'free_form' &&
        (q.questionKind === 'mcq' || q.questionKind === 'true_false' || Boolean(q.options?.length)));
    const isFill =
      part.type === 'cloze_open' ||
      part.type === 'listening_form' ||
      (part.type === 'free_form' && q.questionKind === 'short_answer');
    const isEssay =
      part.type === 'writing' ||
      part.type === 'writing_pictures' ||
      (part.type === 'free_form' && q.questionKind === 'essay');

    const opts = q.options || [];
    const accepted = q.correctList || [];
    const showExp = Boolean(openExpIds[q.id] || (q.explanation && q.explanation.trim()));
    const answerSource = !isEssay ? resolveQuestionAnswerSource(q, exam.source) : undefined;
    const isAiSuggested = answerSource === 'ai_suggested';

    const qKind: FreeFormQuestionKind =
      q.questionKind || (isMcq ? 'mcq' : isFill ? 'short_answer' : 'essay');

    return (
      <div
        key={q.id}
        data-testid={`live-question-${q.number}`}
        draggable={options?.draggable}
        onDragStart={(e) => {
          if (!options?.draggable) return;
          e.dataTransfer.setData(DRAG_MOVE_QUESTION_MIME, String(qIdx));
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => {
          if (!options?.draggable) return;
          if (e.dataTransfer.types.includes(DRAG_MOVE_QUESTION_MIME)) {
            e.preventDefault();
            setDragOverQIdx(qIdx);
          }
        }}
        onDragLeave={() => {
          if (dragOverQIdx === qIdx) setDragOverQIdx(null);
        }}
        onDrop={(e) => {
          if (!options?.draggable) return;
          const rawFrom = e.dataTransfer.getData(DRAG_MOVE_QUESTION_MIME);
          setDragOverQIdx(null);
          if (rawFrom !== '') {
            e.preventDefault();
            const fromIdx = Number(rawFrom);
            if (!Number.isNaN(fromIdx) && fromIdx !== qIdx) {
              onReorderQuestions(partIdx, fromIdx, qIdx);
              onSelectPartAndQuestion(partIdx, qIdx);
            }
          }
        }}
        onClick={() => onSelectPartAndQuestion(partIdx, qIdx)}
        className={`group relative rounded-lg border transition p-3 sm:p-4 space-y-3 ${
          dragOverQIdx === qIdx
            ? 'border-t-2 border-t-[#4338CA] border-indigo-200 bg-indigo-50/20'
            : isAiSuggested
              ? 'border-amber-400 bg-amber-50/45 shadow-xs'
              : isSelected
                ? 'border-[#4338CA]/50 bg-white shadow-xs'
                : 'border-slate-200/80 bg-white hover:border-slate-300'
        }`}
      >
        {/* AI-Suggested Answer Highlight Banner with Explanation & Explicit Confirmation */}
        {isAiSuggested && (
          <div
            data-testid={`ai-suggested-banner-${q.number}`}
            className="rounded-lg border border-amber-300 bg-amber-100/70 px-3 py-2 flex flex-wrap items-start justify-between gap-2 text-xs text-amber-950"
          >
            <div className="space-y-1 flex-1 min-w-[200px]">
              <div className="flex items-center gap-1.5 font-display font-bold text-amber-900">
                <Sparkles className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                <span>AI đề xuất đáp án — Chưa xác nhận</span>
              </div>
              <p className="text-amber-900/90 leading-relaxed">
                {q.explanation?.trim()
                  ? q.explanation
                  : 'Đáp án này do AI đề xuất vì không in sẵn trên đề giấy. Vui lòng kiểm tra lại và bấm xác nhận trước khi phát hành.'}
              </p>
            </div>
            <button
              type="button"
              data-testid={`confirm-ai-answer-${q.number}`}
              onClick={(e) => {
                e.stopPropagation();
                onUpdateQuestion(partIdx, qIdx, (curr) => ({
                  ...curr,
                  answerSource: 'admin_confirmed',
                }));
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white font-display font-bold text-[11px] transition shrink-0 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              Xác nhận đáp án
            </button>
          </div>
        )}
        {/* Question Header Row: Grip + Auto-numbered Badge + Inline Prompt + Hover Actions */}
        <div className="flex items-start gap-2">
          {(options?.draggable || options?.isFreeForm) && (
            <span
              title="Kéo để đổi vị trí câu hỏi"
              aria-label={`Kéo thả đổi thứ tự câu ${q.number}`}
              className="mt-1 p-0.5 text-slate-300 group-hover:text-slate-500 cursor-grab active:cursor-grabbing shrink-0"
            >
              <GripVertical className="w-4 h-4" aria-hidden="true" />
            </span>
          )}

          <span
            className={`inline-flex items-center justify-center min-w-[28px] h-7 px-1.5 rounded border font-mono tabular-nums text-xs font-bold shrink-0 ${
              isSelected
                ? 'bg-[#4338CA] text-white border-[#4338CA]'
                : 'bg-slate-100 text-[#14213D] border-slate-300'
            }`}
          >
            {q.number}
          </span>

          <div className="flex-1 min-w-0">
            {!options?.hidePrompt ? (
              isEssay ? (
                <textarea
                  rows={3}
                  aria-label={`Đề bài câu ${q.number}`}
                  value={q.prompt || ''}
                  onChange={(e) =>
                    onUpdateQuestion(partIdx, qIdx, (curr) => ({ ...curr, prompt: e.target.value }))
                  }
                  placeholder={`Nhập đề bài viết câu ${q.number}...`}
                  className="w-full px-2 py-1 -ml-2 rounded border border-transparent hover:border-slate-200 focus:border-[#4338CA] focus:bg-white font-display font-bold text-sm sm:text-base text-[#14213D] leading-snug outline-none resize-y bg-transparent"
                />
              ) : (
                <input
                  type="text"
                  aria-label={`Nội dung câu hỏi ${q.number}`}
                  value={q.prompt || ''}
                  onChange={(e) =>
                    onUpdateQuestion(partIdx, qIdx, (curr) => ({ ...curr, prompt: e.target.value }))
                  }
                  placeholder={
                    part.type === 'mcq_card_split'
                      ? `Choose the correct answer for notice ${q.number}.`
                      : `Nhập nội dung câu hỏi ${q.number}...`
                  }
                  className="w-full px-2 py-0.5 -ml-2 rounded border border-transparent hover:border-slate-200 focus:border-[#4338CA] focus:bg-white font-display font-bold text-sm sm:text-base text-[#14213D] leading-snug outline-none bg-transparent"
                />
              )
            ) : (
              <div className="pt-0.5 text-sm font-display font-bold text-[#14213D]">
                Gap {q.number}
              </div>
            )}
          </div>

          {/* Subtle contextual actions (duplicate + delete) */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDuplicateQuestion(partIdx, qIdx);
              }}
              title="Nhân bản câu này"
              aria-label={`Nhân bản câu ${q.number}`}
              className="p-1.5 rounded text-slate-400 hover:text-[#4338CA] hover:bg-indigo-50 transition cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (options?.onRemoveBlock) {
                  options.onRemoveBlock();
                } else {
                  onDeleteQuestion(partIdx, qIdx);
                }
              }}
              title="Xóa câu này"
              aria-label={`Xóa câu ${q.number}`}
              className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Listening MCQ Optional Inline Image */}
        {part.type === 'listening_mcq' && (
          <div className="pl-0 sm:pl-9 space-y-2">
            {q.cardImageDataUrl && (
              <div className="inline-block relative bg-white p-1.5 rounded border border-slate-200">
                <img
                  src={q.cardImageDataUrl}
                  alt={`Hình minh họa câu ${q.number}`}
                  className="max-h-40 object-contain rounded"
                />
                <button
                  type="button"
                  onClick={() =>
                    onUpdateQuestion(partIdx, qIdx, (curr) => ({
                      ...curr,
                      cardImageDataUrl: undefined,
                    }))
                  }
                  aria-label={`Gỡ ảnh câu ${q.number}`}
                  className="absolute top-1 right-1 p-1 rounded bg-white/90 text-rose-600 border border-slate-200 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onDirectImageUpload({
                    kind: 'question',
                    partIdx,
                    qIdx,
                    label: `Câu ${q.number}`,
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-600 cursor-pointer"
              >
                <Upload className="w-3 h-3" aria-hidden="true" />
                Ảnh câu hỏi
              </button>
              <button
                type="button"
                onClick={() =>
                  onStartPaperCrop({
                    kind: 'question',
                    partIdx,
                    qIdx,
                    label: `Câu ${q.number}`,
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-[11px] font-semibold text-[#4338CA] cursor-pointer"
              >
                <Crop className="w-3 h-3" aria-hidden="true" />
                Cắt đề giấy
              </button>
            </div>
          </div>
        )}

        {/* MCQ / True-False Options Directly Styled as Radio Rows */}
        {isMcq && (
          <div className="space-y-1.5 pl-0 sm:pl-9">
            {opts.map((opt, optIdx) => {
              const isCorrect = q.correct === opt.key;
              return (
                <div
                  key={`${opt.key}-${optIdx}`}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-md border transition ${
                    isCorrect
                      ? 'bg-emerald-50/70 border-emerald-400'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateQuestion(partIdx, qIdx, (curr) => ({
                        ...curr,
                        correct: opt.key,
                        answerSource: 'admin_confirmed',
                      }));
                    }}
                    aria-pressed={isCorrect}
                    aria-label={`Chọn lựa chọn ${optIdx + 1} câu ${q.number} làm đáp án đúng`}
                    title={isCorrect ? 'Đáp án đúng' : 'Bấm để đặt làm đáp án đúng'}
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition cursor-pointer ${
                      isCorrect
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'bg-white border-slate-300 hover:border-emerald-500'
                    }`}
                  >
                    {isCorrect && <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />}
                  </button>

                  <input
                    type="text"
                    aria-label={`Nội dung lựa chọn ${optIdx + 1} câu ${q.number}`}
                    value={opt.text}
                    onChange={(e) =>
                      onUpdateQuestion(partIdx, qIdx, (curr) => ({
                        ...curr,
                        options: (curr.options || []).map((o, i) =>
                          i === optIdx ? { ...o, text: e.target.value } : o
                        ),
                      }))
                    }
                    placeholder={`Nhập lựa chọn ${optIdx + 1}...`}
                    className="flex-1 min-w-0 bg-transparent text-sm text-[#14213D] outline-none placeholder:text-slate-400"
                  />

                  {isCorrect && (
                    <span className="text-[10px] font-semibold text-emerald-700 whitespace-nowrap shrink-0 hidden sm:inline">
                      Đáp án đúng
                    </span>
                  )}

                  {opts.length > 2 && q.questionKind !== 'true_false' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateQuestion(partIdx, qIdx, (curr) => {
                          const nextOpts = (curr.options || []).filter((_, i) => i !== optIdx);
                          const nextCorrect =
                            curr.correct === opt.key ? nextOpts[0]?.key || 'A' : curr.correct;
                          return { ...curr, options: nextOpts, correct: nextCorrect };
                        });
                      }}
                      aria-label={`Xóa lựa chọn ${optIdx + 1}`}
                      className="p-0.5 text-slate-300 hover:text-rose-600 transition cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}

            {opts.length < NEXT_OPTION_KEYS.length && q.questionKind !== 'true_false' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const used = new Set(opts.map((o) => o.key));
                  const nextKey =
                    NEXT_OPTION_KEYS.find((k) => !used.has(k)) ||
                    String.fromCharCode(65 + opts.length);
                  onUpdateQuestion(partIdx, qIdx, (curr) => ({
                    ...curr,
                    options: [...(curr.options || []), { key: nextKey, text: '' }],
                  }));
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#4338CA] hover:underline pt-0.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Thêm lựa chọn
              </button>
            )}
          </div>
        )}

        {/* Short Answer / Fill-in-the-blank Live Input + Accepted Keys */}
        {isFill && (
          <div className="pl-0 sm:pl-9 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {accepted.map((ans, aIdx) => (
                <span
                  key={`${ans}-${aIdx}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-300 text-emerald-900 font-mono text-xs font-semibold"
                >
                  {ans}
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateQuestion(partIdx, qIdx, (curr) => ({
                        ...curr,
                        correctList: (curr.correctList || []).filter((_, i) => i !== aIdx),
                        answerSource: 'admin_confirmed',
                      }))
                    }
                    aria-label={`Xóa đáp án ${ans}`}
                    className="text-emerald-700 hover:text-rose-600 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
              <input
                type="text"
                value={fillTagDrafts[q.id] || ''}
                onChange={(e) =>
                  setFillTagDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    handleAddFillTag(qIdx, q);
                  }
                }}
                onBlur={() => handleAddFillTag(qIdx, q)}
                placeholder="+ Nhập đáp án đúng (Enter)..."
                className="px-2.5 py-1 text-xs border border-slate-300 rounded-md focus:border-[#4338CA] outline-none min-w-[180px]"
              />
            </div>
          </div>
        )}

        {/* Essay / Writing Student Textarea Mock + Word Limit */}
        {isEssay && (
          <div className="pl-0 sm:pl-9 space-y-2">
            <div className="rounded-md border border-dashed border-slate-300 bg-slate-50/70 px-3 py-4 text-xs text-slate-400">
              Khung nhập bài viết của thí sinh (tự động đếm số từ khi làm bài)...
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-600">
              <label className="inline-flex items-center gap-1.5 font-semibold">
                Số từ tối thiểu:
                <input
                  type="number"
                  min={5}
                  max={500}
                  value={q.minWords ?? 25}
                  onChange={(e) =>
                    onUpdateQuestion(partIdx, qIdx, (curr) => ({
                      ...curr,
                      minWords: Math.max(5, Number(e.target.value) || 25),
                    }))
                  }
                  className="w-16 px-2 py-0.5 border border-slate-300 rounded font-mono tabular-nums text-[#14213D] bg-white"
                />
                từ
              </label>
            </div>
          </div>
        )}

        {/* Quiet Optional Explanation Toggle & Free-Form Kind Selector */}
        <div className="pl-0 sm:pl-9 flex flex-wrap items-center justify-between gap-2">
          <div className="flex-1 min-w-[160px]">
            {!showExp ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenExpIds((prev) => ({ ...prev, [q.id]: true }));
                }}
                className="text-[11px] font-semibold text-slate-400 hover:text-[#4338CA] cursor-pointer"
              >
                + Giải thích đáp án
              </button>
            ) : (
              <input
                type="text"
                value={q.explanation || ''}
                onChange={(e) =>
                  onUpdateQuestion(partIdx, qIdx, (curr) => ({
                    ...curr,
                    explanation: e.target.value,
                  }))
                }
                placeholder="Giải thích ngắn hiện sau khi thí sinh nộp bài..."
                className="w-full px-2.5 py-1 text-xs bg-slate-50 border border-slate-200 rounded focus:border-[#4338CA] focus:bg-white outline-none text-slate-700"
              />
            )}
          </div>
          {answerSource && !isAiSuggested && (
            <span className="text-[10px] font-semibold text-slate-400 whitespace-nowrap shrink-0">
              {answerSource === 'printed' ? 'Nguồn: In trên đề' : 'Nguồn: Admin đã xác nhận'}
            </span>
          )}
          {options?.isFreeForm && (
            <select
              aria-label={`Đổi loại câu hỏi ${q.number}`}
              value={qKind}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) =>
                handleChangeFreeFormQuestionKind(qIdx, e.target.value as FreeFormQuestionKind)
              }
              className="text-[11px] font-semibold text-slate-500 bg-slate-50 border border-slate-200 rounded px-2 py-0.5 outline-none focus:border-[#4338CA] cursor-pointer shrink-0"
            >
              {(Object.keys(QUESTION_KIND_LABEL) as FreeFormQuestionKind[]).map((k) => (
                <option key={k} value={k}>
                  {QUESTION_KIND_LABEL[k]}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
    );
  };

  // --- Free-Form Block Renderer (Stimulus + Question Blocks with Drag-and-Drop!) ---
  const renderFreeFormBlockEditor = (blk: FreeFormBlock, fullBlockIdx: number) => {
    const updateBlock = (patch: Partial<FreeFormBlock>) => {
      onUpdatePart(partIdx, (p) => ({
        ...p,
        blocks: (p.blocks || []).map((b) => (b.id === blk.id ? { ...b, ...patch } : b)),
      }));
    };

    const handleBlockDrop = (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOverBlockId(null);
      setIsCanvasDropActive(false);

      const newBlockRaw = e.dataTransfer.getData(DRAG_NEW_BLOCK_MIME);
      if (newBlockRaw) {
        try {
          const payload = JSON.parse(newBlockRaw) as DragNewBlockPayload;
          onInsertFreeFormBlock(partIdx, payload.blockType, payload.questionKind, fullBlockIdx);
        } catch {
          // ignore malformed drag payload
        }
        return;
      }

      const moveIdxRaw = e.dataTransfer.getData(DRAG_MOVE_BLOCK_MIME);
      if (moveIdxRaw !== '') {
        const fromIdx = Number(moveIdxRaw);
        if (!Number.isNaN(fromIdx) && fromIdx !== fullBlockIdx) {
          onReorderFreeFormBlocks(partIdx, fromIdx, fullBlockIdx);
        }
      }
    };

    const commonDragProps = {
      draggable: true,
      onDragStart: (e: React.DragEvent) => {
        e.dataTransfer.setData(DRAG_MOVE_BLOCK_MIME, String(fullBlockIdx));
        e.dataTransfer.effectAllowed = 'move';
      },
      onDragOver: (e: React.DragEvent) => {
        if (
          e.dataTransfer.types.includes(DRAG_NEW_BLOCK_MIME) ||
          e.dataTransfer.types.includes(DRAG_MOVE_BLOCK_MIME)
        ) {
          e.preventDefault();
          e.stopPropagation();
          setDragOverBlockId(blk.id);
        }
      },
      onDragLeave: () => {
        if (dragOverBlockId === blk.id) setDragOverBlockId(null);
      },
      onDrop: handleBlockDrop,
    };

    const dropRingClass =
      dragOverBlockId === blk.id ? 'ring-2 ring-[#4338CA] ring-offset-2' : '';

    if (blk.type === 'question') {
      const qIdx = part.questions.findIndex((q) => q.id === blk.qId);
      const q = qIdx >= 0 ? part.questions[qIdx] : undefined;
      if (!q) return null;

      return (
        <div key={blk.id} {...commonDragProps} className={`rounded-lg ${dropRingClass}`}>
          {renderInlineQuestion(q, qIdx, {
            draggable: false,
            isFreeForm: true,
            onRemoveBlock: () => onRemoveFreeFormBlock(partIdx, blk.id),
          })}
        </div>
      );
    }

    if (blk.type === 'heading') {
      return (
        <div
          key={blk.id}
          {...commonDragProps}
          className={`group rounded-lg border border-slate-200/80 bg-white p-3.5 space-y-1.5 hover:border-slate-300 ${dropRingClass}`}
        >
          <div className="flex items-center gap-1.5">
            <GripVertical className="w-4 h-4 text-slate-300 group-hover:text-slate-500 cursor-grab shrink-0" />
            <input
              type="text"
              value={blk.title || ''}
              onChange={(e) => updateBlock({ title: e.target.value })}
              placeholder="Tiêu đề mục..."
              className="flex-1 font-display text-lg font-extrabold text-[#14213D] bg-transparent outline-none border-b border-transparent focus:border-[#4338CA]"
            />
            <button
              type="button"
              onClick={() => onRemoveFreeFormBlock(partIdx, blk.id)}
              aria-label="Xóa khối tiêu đề"
              className="p-1 text-slate-300 hover:text-rose-600 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <input
            type="text"
            value={blk.content || ''}
            onChange={(e) => updateBlock({ content: e.target.value })}
            placeholder="Mô tả phụ hoặc hướng dẫn ngắn..."
            className="w-full pl-5 text-sm text-slate-600 bg-transparent outline-none"
          />
        </div>
      );
    }

    if (blk.type === 'passage') {
      return (
        <div
          key={blk.id}
          {...commonDragProps}
          className={`group rounded-lg border border-slate-200 bg-[#F8FAFC] p-4 space-y-2 hover:border-slate-300 ${dropRingClass}`}
        >
          <div className="flex items-center gap-1.5">
            <GripVertical className="w-4 h-4 text-slate-300 group-hover:text-slate-500 cursor-grab shrink-0" />
            <input
              type="text"
              value={blk.title || ''}
              onChange={(e) => updateBlock({ title: e.target.value })}
              placeholder="Tiêu đề bài đọc / thông báo..."
              className="flex-1 font-display text-sm font-bold text-[#14213D] bg-transparent outline-none border-b border-transparent focus:border-[#4338CA]"
            />
            <button
              type="button"
              onClick={() => onRemoveFreeFormBlock(partIdx, blk.id)}
              aria-label="Xóa khối đoạn văn"
              className="p-1 text-slate-300 hover:text-rose-600 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <textarea
            rows={5}
            value={blk.content || ''}
            onChange={(e) => updateBlock({ content: e.target.value })}
            placeholder="Nhập hoặc dán nội dung bài đọc tại đây..."
            className="w-full text-sm leading-relaxed text-[#14213D] bg-white border border-slate-200 rounded-md p-2.5 outline-none focus:border-[#4338CA] resize-y"
          />
        </div>
      );
    }

    if (blk.type === 'image') {
      return (
        <div
          key={blk.id}
          {...commonDragProps}
          className={`group rounded-lg border border-slate-200 bg-[#F8FAFC] p-4 space-y-2.5 hover:border-slate-300 ${dropRingClass}`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-1 min-w-0">
              <GripVertical className="w-4 h-4 text-slate-300 group-hover:text-slate-500 cursor-grab shrink-0" />
              <input
                type="text"
                value={blk.title || ''}
                onChange={(e) => updateBlock({ title: e.target.value })}
                placeholder="Tiêu đề hình ảnh..."
                className="flex-1 text-xs font-display font-bold uppercase tracking-wide text-slate-600 bg-transparent outline-none"
              />
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() =>
                  onDirectImageUpload({
                    kind: 'freeform_block',
                    partIdx,
                    blockId: blk.id,
                    label: blk.title || 'Khối ảnh',
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
              >
                <Upload className="w-3 h-3" />
                Tải ảnh
              </button>
              <button
                type="button"
                onClick={() =>
                  onStartPaperCrop({
                    kind: 'freeform_block',
                    partIdx,
                    blockId: blk.id,
                    label: blk.title || 'Khối ảnh',
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-[11px] font-semibold text-[#4338CA] cursor-pointer"
              >
                <Crop className="w-3 h-3" />
                Cắt đề
              </button>
              <button
                type="button"
                onClick={() => onRemoveFreeFormBlock(partIdx, blk.id)}
                aria-label="Xóa khối ảnh"
                className="p-1 text-slate-300 hover:text-rose-600 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {blk.imageDataUrl ? (
            <div className="flex justify-center bg-white border border-slate-200 rounded-md p-2">
              <img
                src={blk.imageDataUrl}
                alt={blk.caption || blk.title || 'Ảnh minh họa'}
                className="max-w-full max-h-64 object-contain rounded"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() =>
                onDirectImageUpload({
                  kind: 'freeform_block',
                  partIdx,
                  blockId: blk.id,
                  label: blk.title || 'Khối ảnh',
                })
              }
              className="w-full py-8 rounded-md border-2 border-dashed border-slate-300 hover:border-[#4338CA] bg-white flex flex-col items-center justify-center gap-1.5 text-xs text-slate-500 hover:text-[#4338CA] transition cursor-pointer"
            >
              <ImageIcon className="w-5 h-5" aria-hidden="true" />
              <span>Bấm để tải ảnh lên hoặc dùng &ldquo;Cắt đề&rdquo; từ PDF/ảnh giấy</span>
            </button>
          )}

          <input
            type="text"
            value={blk.caption || ''}
            onChange={(e) => updateBlock({ caption: e.target.value })}
            placeholder="Chú thích ảnh (tùy chọn)..."
            className="w-full text-center text-xs text-slate-500 bg-transparent outline-none"
          />
        </div>
      );
    }

    // blk.type === 'audio'
    const blockUploadKey = `ff-audio-${partIdx}-${blk.id}`;
    return (
      <div
        key={blk.id}
        {...commonDragProps}
        className={`group rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5 space-y-2.5 hover:border-slate-300 ${dropRingClass}`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <GripVertical className="w-4 h-4 text-slate-300 group-hover:text-slate-500 cursor-grab shrink-0" />
            <Volume2 className="w-4 h-4 text-[#4338CA] shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={blk.title || ''}
              onChange={(e) => updateBlock({ title: e.target.value })}
              placeholder="Tên đoạn Audio..."
              className="flex-1 text-sm font-display font-bold text-[#14213D] bg-transparent outline-none"
            />
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {blk.audioScript?.trim() && (
              <button
                type="button"
                onClick={() => onAuditionTts(blk.audioScript || '')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#4338CA] text-white text-[11px] font-bold cursor-pointer"
              >
                {isAuditioningTts ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                {isAuditioningTts ? 'Dừng' : 'Nghe thử TTS'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onRemoveFreeFormBlock(partIdx, blk.id)}
              aria-label="Xóa khối audio"
              className="p-1 text-slate-300 hover:text-rose-600 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <AudioSourceEditor
          compact
          label="File Audio gốc / Link URL"
          audioUrl={blk.audioUrl}
          onChangeAudioUrl={(nextUrl) => updateBlock({ audioUrl: nextUrl })}
          isUploading={uploadingAudioKey === blockUploadKey}
          onUploadFile={(file) =>
            onUploadAudio(blockUploadKey, file, (url) => updateBlock({ audioUrl: url }))
          }
        />

        <textarea
          rows={2}
          value={blk.audioScript || ''}
          onChange={(e) => updateBlock({ audioScript: e.target.value })}
          placeholder="Kịch bản lời thoại (chỉ lưu trên máy chủ để tạo giọng đọc AI, không gửi cho thí sinh)..."
          className="w-full text-xs leading-relaxed bg-white border border-slate-200 rounded p-2 outline-none focus:border-[#4338CA]"
        />
      </div>
    );
  };

  // --- Main Workspace Body per Part Type (Exact Student Layout, Inline Editable!) ---
  const renderPartWorkspace = () => {
    // 1. Reading Part 1: Notice/Message (Left) + Single Active MCQ (Right)
    if (part.type === 'mcq_card_split') {
      if (!activeQ) return null;
      return (
        <div className="grid lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 min-h-[460px] bg-white">
          {/* Left Stimulus Card */}
          <div className="p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2 gap-2">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <span className="inline-flex items-center justify-center min-w-[28px] h-7 px-1.5 rounded bg-[#4338CA] text-white font-mono text-xs font-bold shrink-0">
                  {activeQ.number}
                </span>
                <input
                  type="text"
                  aria-label={`Tiêu đề thẻ câu ${activeQ.number}`}
                  value={activeQ.cardTitle || ''}
                  onChange={(e) =>
                    onUpdateQuestion(partIdx, safeQIdx, (curr) => ({
                      ...curr,
                      cardTitle: e.target.value,
                    }))
                  }
                  placeholder={`NOTICE ${activeQ.number}`}
                  className="flex-1 min-w-0 font-display font-bold text-xs uppercase tracking-wide text-slate-600 bg-transparent outline-none border-b border-transparent focus:border-[#4338CA]"
                />
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onDirectImageUpload({
                      kind: 'question',
                      partIdx,
                      qIdx: safeQIdx,
                      label: `Câu ${activeQ.number}`,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
                >
                  <Upload className="w-3 h-3" aria-hidden="true" />
                  Ảnh
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onStartPaperCrop({
                      kind: 'question',
                      partIdx,
                      qIdx: safeQIdx,
                      label: `Câu ${activeQ.number}`,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-[11px] font-semibold text-[#4338CA] cursor-pointer"
                >
                  <Crop className="w-3 h-3" aria-hidden="true" />
                  Cắt đề
                </button>
              </div>
            </div>

            <div className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-4 space-y-3">
              {activeQ.cardImageDataUrl ? (
                <div className="space-y-2 text-center">
                  <div className="inline-block bg-white p-2 rounded border border-slate-200">
                    <img
                      src={activeQ.cardImageDataUrl}
                      alt={`Ảnh Notice câu ${activeQ.number}`}
                      className="max-w-full max-h-[300px] object-contain rounded"
                    />
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateQuestion(partIdx, safeQIdx, (curr) => ({
                          ...curr,
                          cardImageDataUrl: undefined,
                        }))
                      }
                      className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                    >
                      Gỡ ảnh để nhập văn bản
                    </button>
                  </div>
                </div>
              ) : (
                <textarea
                  rows={6}
                  aria-label={`Nội dung Notice câu ${activeQ.number}`}
                  value={activeQ.cardBody || ''}
                  onChange={(e) =>
                    onUpdateQuestion(partIdx, safeQIdx, (curr) => ({
                      ...curr,
                      cardBody: e.target.value,
                    }))
                  }
                  placeholder="Nhập nội dung biển báo / tin nhắn / email tại đây, hoặc bấm 'Ảnh' / 'Cắt đề' ở góc phải..."
                  className="w-full font-mono text-sm leading-relaxed text-[#14213D] bg-transparent outline-none resize-y"
                />
              )}
            </div>
          </div>

          {/* Right Active MCQ */}
          <div className="p-5 sm:p-6">
            {renderInlineQuestion(activeQ, safeQIdx, { draggable: false })}
          </div>
        </div>
      );
    }

    // 2. Reading Part 2 & 3: Editable Passage (Left) + Drag-and-Drop MCQ list (Right)
    if (part.type === 'split_mcq') {
      const blocks =
        part.passageBlocks && part.passageBlocks.length > 0
          ? part.passageBlocks
          : [{ heading: '', paragraphs: [part.passageTemplate || ''] }];

      return (
        <div className="grid lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 min-h-[480px] bg-white">
          <div className="p-5 sm:p-6 space-y-4 max-h-[580px] overflow-y-auto">
            <input
              type="text"
              aria-label="Tiêu đề bài đọc"
              value={part.passageTitle || ''}
              onChange={(e) =>
                onUpdatePart(partIdx, (p) => ({ ...p, passageTitle: e.target.value }))
              }
              placeholder="Tiêu đề bài đọc..."
              className="w-full font-display text-xl font-extrabold text-[#14213D] bg-transparent border-b border-transparent hover:border-slate-200 focus:border-[#4338CA] outline-none pb-1"
            />
            {part.storyImages && part.storyImages.length > 0 && (
              <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-[11px] font-bold uppercase tracking-wide text-slate-600">
                    Ảnh minh họa Part {part.partNumber} ({part.storyImages.length})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onDirectImageUpload({
                          kind: 'story_add',
                          partIdx,
                          label: `Ảnh Part ${part.partNumber}`,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
                    >
                      <Upload className="w-3 h-3" />
                      Tải ảnh
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onStartPaperCrop({
                          kind: 'story_add',
                          partIdx,
                          label: `Ảnh Part ${part.partNumber}`,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-indigo-200 bg-indigo-50 text-[11px] font-semibold text-[#4338CA] cursor-pointer"
                    >
                      <Crop className="w-3 h-3" />
                      Cắt đề
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {part.storyImages.map((imgUrl, idx) => (
                    <div
                      key={idx}
                      className="relative bg-white border border-slate-200 rounded-md p-1.5"
                    >
                      <img
                        src={imgUrl}
                        alt={`Ảnh minh họa Part ${part.partNumber} - ${idx + 1}`}
                        className="w-full h-24 object-contain rounded"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          onUpdatePart(partIdx, (p) => ({
                            ...p,
                            storyImages: (p.storyImages || []).filter((_, i) => i !== idx),
                          }))
                        }
                        aria-label={`Xóa ảnh ${idx + 1}`}
                        className="absolute top-1 right-1 p-0.5 rounded bg-white/90 text-rose-600 border border-slate-200 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {blocks.map((block, bIdx) => (
              <div
                key={bIdx}
                className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-3.5 space-y-2"
              >
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={block.heading || ''}
                    onChange={(e) =>
                      onUpdatePart(partIdx, (p) => {
                        const nextBlocks = [...blocks];
                        nextBlocks[bIdx] = { ...nextBlocks[bIdx], heading: e.target.value };
                        return { ...p, passageBlocks: nextBlocks };
                      })
                    }
                    placeholder="Tiêu đề đoạn (VD: Person A / Paragraph 1)..."
                    className="flex-1 font-display text-sm font-bold text-[#14213D] bg-transparent outline-none"
                  />
                  {blocks.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdatePart(partIdx, (p) => ({
                          ...p,
                          passageBlocks: blocks.filter((_, i) => i !== bIdx),
                        }))
                      }
                      aria-label="Xóa đoạn đọc"
                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <textarea
                  rows={4}
                  value={block.paragraphs.join('\n\n')}
                  onChange={(e) =>
                    onUpdatePart(partIdx, (p) => {
                      const nextBlocks = [...blocks];
                      nextBlocks[bIdx] = {
                        ...nextBlocks[bIdx],
                        paragraphs: e.target.value
                          .split(/\n{2,}/)
                          .map((s) => s.trim())
                          .filter(Boolean),
                      };
                      return { ...p, passageBlocks: nextBlocks };
                    })
                  }
                  placeholder="Nhập nội dung đoạn văn..."
                  className="w-full text-sm leading-relaxed text-[#14213D] bg-white border border-slate-200 rounded p-2.5 outline-none focus:border-[#4338CA] resize-y"
                />
              </div>
            ))}
            <button
              type="button"
              onClick={() =>
                onUpdatePart(partIdx, (p) => ({
                  ...p,
                  passageBlocks: [...blocks, { heading: '', paragraphs: [''] }],
                }))
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#4338CA] hover:underline cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Thêm đoạn văn
            </button>
          </div>

          <div className="p-5 sm:p-6 space-y-3.5 max-h-[580px] overflow-y-auto">
            {part.questions.map((q, qIdx) =>
              renderInlineQuestion(q, qIdx, { draggable: true })
            )}
          </div>
        </div>
      );
    }

    // 3. Reading Part 4 & 5: Cloze Passage Template + Draggable Questions
    if (part.type === 'split_cloze_mcq' || part.type === 'cloze_open') {
      const template = part.passageTemplate || '';
      return (
        <div className="grid lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 min-h-[460px] bg-white">
          <div className="p-5 sm:p-6 space-y-3">
            <input
              type="text"
              value={part.passageTitle || ''}
              onChange={(e) =>
                onUpdatePart(partIdx, (p) => ({ ...p, passageTitle: e.target.value }))
              }
              placeholder="Tiêu đề đoạn Cloze..."
              className="w-full font-display text-xl font-extrabold text-[#14213D] bg-transparent border-b border-transparent hover:border-slate-200 focus:border-[#4338CA] outline-none pb-1"
            />
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
              <span>Chèn nhanh chỗ trống:</span>
              {part.questions.map((q) => {
                const linked = template.includes(`{{gap:${q.number}}}`);
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() =>
                      onUpdatePart(partIdx, (p) => ({
                        ...p,
                        passageTemplate: `${p.passageTemplate || ''} {{gap:${q.number}}}`.trim(),
                      }))
                    }
                    className={`px-1.5 py-0.5 rounded font-mono font-bold border cursor-pointer ${
                      linked
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-amber-50 border-amber-300 text-amber-800'
                    }`}
                  >
                    + {`{{gap:${q.number}}}`}
                  </button>
                );
              })}
            </div>
            <textarea
              rows={10}
              value={template}
              onChange={(e) =>
                onUpdatePart(partIdx, (p) => ({ ...p, passageTemplate: e.target.value }))
              }
              placeholder="Nhập đoạn văn và dùng {{gap:1}}, {{gap:2}} cho các chỗ trống..."
              className="w-full text-sm leading-[1.8] text-[#14213D] bg-[#F8FAFC] border border-slate-200 rounded-lg p-3.5 outline-none focus:border-[#4338CA] focus:bg-white resize-y"
            />
          </div>

          <div className="p-5 sm:p-6 space-y-3 max-h-[560px] overflow-y-auto">
            {part.questions.map((q, qIdx) =>
              renderInlineQuestion(q, qIdx, {
                draggable: true,
                hidePrompt: part.type === 'cloze_open',
              })
            )}
          </div>
        </div>
      );
    }

    // 4. Writing Part 6 & 7 (with 3 Story Pictures for Part 7)
    if (part.type === 'writing' || part.type === 'writing_pictures') {
      const storyImgs = part.storyImages || [];
      return (
        <div className="grid lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 min-h-[440px] bg-white">
          <div className="p-5 sm:p-6 space-y-4">
            {(part.type === 'writing_pictures' || storyImgs.length > 0) && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-xs font-bold uppercase tracking-wide text-slate-500">
                    Ảnh minh họa Part {part.partNumber} ({storyImgs.length})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onDirectImageUpload({
                          kind: 'story_add',
                          partIdx,
                          label: `Tranh ${storyImgs.length + 1}`,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
                    >
                      <Upload className="w-3 h-3" />
                      Tải ảnh
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onStartPaperCrop({
                          kind: 'story_add',
                          partIdx,
                          label: `Tranh ${storyImgs.length + 1}`,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-indigo-50 text-[11px] font-semibold text-[#4338CA] cursor-pointer"
                    >
                      <Crop className="w-3 h-3" />
                      Cắt đề
                    </button>
                  </div>
                </div>
                {storyImgs.length > 0 ? (
                  <div className="grid grid-cols-3 gap-2">
                    {storyImgs.map((imgUrl, idx) => (
                      <div
                        key={idx}
                        className="relative bg-white border border-slate-200 rounded-md p-1.5"
                      >
                        <img
                          src={imgUrl}
                          alt={`Tranh ${idx + 1}`}
                          className="w-full h-24 object-contain rounded"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            onUpdatePart(partIdx, (p) => ({
                              ...p,
                              storyImages: (p.storyImages || []).filter((_, i) => i !== idx),
                            }))
                          }
                          aria-label={`Xóa tranh ${idx + 1}`}
                          className="absolute top-1 right-1 p-0.5 rounded bg-white/90 text-rose-600 border border-slate-200 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-lg p-3 bg-[#F8FAFC]">
                    <StoryPicturesSvg />
                  </div>
                )}
              </div>
            )}

            {activeQ && renderInlineQuestion(activeQ, safeQIdx, { draggable: false })}
          </div>

          <div className="p-5 sm:p-6 bg-[#F8FAFC]/50 flex flex-col justify-between gap-4">
            <div className="space-y-2 flex-1 flex flex-col">
              <div className="text-xs font-display font-bold text-slate-500 uppercase tracking-wide">
                Khung làm bài viết của thí sinh (Xem trước)
              </div>
              <div className="flex-1 min-h-[260px] rounded-md border border-slate-300 bg-white p-4 text-sm text-slate-400">
                Thí sinh sẽ nhập bài viết tại đây (tự động đếm từ theo yêu cầu tối thiểu)...
              </div>
            </div>
            <div className="flex items-center justify-between text-xs font-mono text-slate-500">
              <span>Words: 0</span>
              <span>Target: ≥ {activeQ?.minWords ?? 25} words</span>
            </div>
          </div>
        </div>
      );
    }

    // 5. Listening MCQ & Listening Form
    if (part.type === 'listening_mcq' || part.type === 'listening_form') {
      const partAudioUploadKey = `part-audio-${partIdx}`;
      return (
        <div className="p-5 sm:p-6 bg-white space-y-4 max-h-[580px] overflow-y-auto">
          <div className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-3.5 space-y-3 max-w-3xl mx-auto">
            <AudioSourceEditor
              label={`File Audio gốc / URL cho Part ${part.partNumber}`}
              audioUrl={part.audioUrl}
              inheritedAudioUrl={exam.audioUrl}
              onChangeAudioUrl={(nextUrl) =>
                onUpdatePart(partIdx, (p) => ({ ...p, audioUrl: nextUrl }))
              }
              isUploading={uploadingAudioKey === partAudioUploadKey}
              onUploadFile={(file) =>
                onUploadAudio(partAudioUploadKey, file, (url) =>
                  onUpdatePart(partIdx, (p) => ({ ...p, audioUrl: url }))
                )
              }
            />

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-display font-bold text-[#14213D]">
                  <Volume2 className="w-4 h-4 text-[#4338CA]" aria-hidden="true" />
                  Kịch bản Audio Script (dự phòng TTS / Gemini Voice)
                </span>
                <button
                  type="button"
                  disabled={!(part.audioScript || '').trim()}
                  onClick={() => onAuditionTts(part.audioScript || '')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#4338CA] disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                >
                  {isAuditioningTts ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  {isAuditioningTts ? 'Dừng' : 'Nghe thử TTS'}
                </button>
              </div>
              <textarea
                rows={2}
                value={part.audioScript || ''}
                onChange={(e) =>
                  onUpdatePart(partIdx, (p) => ({ ...p, audioScript: e.target.value }))
                }
                placeholder="Nhập kịch bản lời thoại Tiếng Anh (dùng khi chưa có file audio gốc hoặc để mở Script dự phòng trên di động)..."
                className="w-full text-xs bg-white border border-slate-200 rounded p-2 outline-none focus:border-[#4338CA]"
              />
            </div>
          </div>

          <div className="max-w-3xl mx-auto space-y-3">
            {part.type === 'listening_form' && (
              <input
                type="text"
                value={part.formTitle || ''}
                onChange={(e) =>
                  onUpdatePart(partIdx, (p) => ({ ...p, formTitle: e.target.value }))
                }
                placeholder="Tiêu đề biểu mẫu Listening..."
                className="w-full text-center font-display text-lg font-extrabold text-[#14213D] bg-transparent border-b border-slate-200 pb-2 outline-none focus:border-[#4338CA]"
              />
            )}
            {part.questions.map((q, qIdx) =>
              renderInlineQuestion(q, qIdx, { draggable: true })
            )}
          </div>
        </div>
      );
    }

    // 6. FREE-FORM CUSTOM BUILDER CANVAS (Single or Split 2-Column with Drag-and-Drop!)
    const blocks = part.blocks || [];
    const layout: FreeFormLayout = part.freeFormLayout || 'split';

    const handleDropAtEnd = (e: React.DragEvent) => {
      e.preventDefault();
      setIsCanvasDropActive(false);
      setDragOverBlockId(null);

      const newBlockRaw = e.dataTransfer.getData(DRAG_NEW_BLOCK_MIME);
      if (newBlockRaw) {
        try {
          const payload = JSON.parse(newBlockRaw) as DragNewBlockPayload;
          onInsertFreeFormBlock(partIdx, payload.blockType, payload.questionKind);
        } catch {
          // ignore
        }
        return;
      }

      const moveIdxRaw = e.dataTransfer.getData(DRAG_MOVE_BLOCK_MIME);
      if (moveIdxRaw !== '') {
        const fromIdx = Number(moveIdxRaw);
        if (!Number.isNaN(fromIdx) && fromIdx !== blocks.length - 1) {
          onReorderFreeFormBlocks(partIdx, fromIdx, Math.max(0, blocks.length - 1));
        }
      }
    };

    const canvasDropHandlers = {
      onDragOver: (e: React.DragEvent) => {
        if (
          e.dataTransfer.types.includes(DRAG_NEW_BLOCK_MIME) ||
          e.dataTransfer.types.includes(DRAG_MOVE_BLOCK_MIME)
        ) {
          e.preventDefault();
          setIsCanvasDropActive(true);
        }
      },
      onDragLeave: () => setIsCanvasDropActive(false),
      onDrop: handleDropAtEnd,
    };

    if (layout === 'split') {
      const stimulusEntries = blocks
        .map((blk, idx) => ({ blk, idx }))
        .filter((item) => item.blk.type !== 'question');
      const questionEntries = blocks
        .map((blk, idx) => ({ blk, idx }))
        .filter((item) => item.blk.type === 'question');

      return (
        <div
          {...canvasDropHandlers}
          className={`grid lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 min-h-[480px] bg-white transition ${
            isCanvasDropActive ? 'bg-indigo-50/20' : ''
          }`}
        >
          {/* Left Column: Stimulus Blocks */}
          <div className="p-5 sm:p-6 space-y-3.5 max-h-[580px] overflow-y-auto">
            {stimulusEntries.length === 0 ? (
              <div className="py-12 border-2 border-dashed border-slate-200 rounded-lg text-center space-y-2 text-xs text-slate-400">
                <p className="font-semibold text-slate-500">Cột trái: Tài liệu / Đề bài</p>
                <p>Kéo thả khối Đoạn văn, Ảnh, Audio từ thanh bên trái vào đây</p>
              </div>
            ) : (
              stimulusEntries.map(({ blk, idx }) => renderFreeFormBlockEditor(blk, idx))
            )}
          </div>

          {/* Right Column: Question Blocks */}
          <div className="p-5 sm:p-6 space-y-3.5 max-h-[580px] overflow-y-auto">
            {questionEntries.length === 0 ? (
              <div className="py-12 border-2 border-dashed border-slate-200 rounded-lg text-center space-y-2 text-xs text-slate-400">
                <p className="font-semibold text-slate-500">Cột phải: Câu hỏi</p>
                <p>Kéo thả Trắc nghiệm, Đúng/Sai, Điền từ hoặc Tự luận vào đây</p>
              </div>
            ) : (
              questionEntries.map(({ blk, idx }) => renderFreeFormBlockEditor(blk, idx))
            )}
          </div>
        </div>
      );
    }

    // Free-Form Single Column
    return (
      <div
        {...canvasDropHandlers}
        className={`p-5 sm:p-6 min-h-[480px] max-h-[580px] overflow-y-auto bg-white transition ${
          isCanvasDropActive ? 'bg-indigo-50/20' : ''
        }`}
      >
        <div className="max-w-3xl mx-auto space-y-3.5">
          {blocks.length === 0 ? (
            <div className="py-16 border-2 border-dashed border-slate-200 rounded-lg text-center space-y-2 text-xs text-slate-400">
              <p className="font-semibold text-slate-600">Canvas Free-Form đang trống</p>
              <p>Kéo thả hoặc bấm các khối bên trái để thêm nội dung &amp; câu hỏi</p>
            </div>
          ) : (
            blocks.map((blk, idx) => renderFreeFormBlockEditor(blk, idx))
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      data-testid="live-preview-canvas"
      className="bg-white border border-[#D5DDE7] rounded-xl overflow-hidden flex flex-col portal-card"
    >
      {/* 1. Dark Header (Inline Editable Title) */}
      <div className="bg-[#14213D] text-white h-11 px-3 sm:px-4 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <span className="px-1.5 py-0.5 rounded bg-[#4338CA] font-display font-black text-[11px] shrink-0">
            {APP_BADGE}
          </span>
          <input
            type="text"
            aria-label="Tiêu đề đề thi"
            value={exam.title}
            onChange={(e) => onUpdateExamMeta({ title: e.target.value })}
            placeholder="Nhập tên đề thi..."
            className="flex-1 min-w-0 bg-transparent text-white font-display font-bold text-xs sm:text-sm outline-none border-b border-transparent hover:border-white/30 focus:border-indigo-300 truncate"
          />
        </div>
        <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900/80 border border-slate-700 text-amber-300 font-mono tabular-nums text-[11px] font-bold whitespace-nowrap shrink-0">
          <Clock className="w-3 h-3" aria-hidden="true" />
          <span>{exam.durationMinutes} min left</span>
        </div>
      </div>

      {/* 2. Rubric Bar (Inline Editable Part Title + Instruction + Free-Form Layout Switch) */}
      <div className="bg-[#F8FAFC] border-b border-slate-200 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex-1 min-w-[200px] space-y-0.5">
          <div className="flex items-center gap-2">
            {!/^part\s+\d+/i.test(part.title.trim()) && (
              <>
                <span className="font-mono text-xs font-bold text-[#4338CA] shrink-0">
                  Part {part.partNumber}
                </span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
              </>
            )}
            <input
              type="text"
              aria-label="Tiêu đề Part hiện tại"
              value={part.title}
              onChange={(e) => onUpdatePart(partIdx, (p) => ({ ...p, title: e.target.value }))}
              placeholder="Tên Part..."
              className="flex-1 min-w-0 font-display font-bold text-sm text-[#14213D] bg-transparent outline-none border-b border-transparent hover:border-slate-300 focus:border-[#4338CA]"
            />
          </div>
          <input
            type="text"
            aria-label="Hướng dẫn làm bài của Part"
            value={part.instruction}
            onChange={(e) =>
              onUpdatePart(partIdx, (p) => ({ ...p, instruction: e.target.value }))
            }
            placeholder="Nhập chỉ dẫn làm bài cho thí sinh..."
            className="w-full text-xs text-slate-600 bg-transparent outline-none border-b border-transparent hover:border-slate-300 focus:border-[#4338CA]"
          />
        </div>

        {/* Free-Form Layout Toggle (Single vs 2-Column Split) */}
        {part.type === 'free_form' && (
          <div
            role="group"
            aria-label="Bố cục Free-Form"
            className="inline-flex items-center bg-slate-200/70 p-0.5 rounded-lg text-xs shrink-0"
          >
            <button
              type="button"
              onClick={() =>
                onUpdatePart(partIdx, (p) => ({ ...p, freeFormLayout: 'single' }))
              }
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold transition cursor-pointer whitespace-nowrap ${
                (part.freeFormLayout || 'split') === 'single'
                  ? 'bg-white text-[#14213D] shadow-xs'
                  : 'text-slate-600 hover:text-[#14213D]'
              }`}
            >
              <Rows3 className="w-3.5 h-3.5" aria-hidden="true" />
              1 cột
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdatePart(partIdx, (p) => ({ ...p, freeFormLayout: 'split' }))
              }
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold transition cursor-pointer whitespace-nowrap ${
                (part.freeFormLayout || 'split') === 'split'
                  ? 'bg-white text-[#14213D] shadow-xs'
                  : 'text-slate-600 hover:text-[#14213D]'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
              Chia đôi
            </button>
          </div>
        )}
      </div>

      {/* 3. Live Editable Exam Workspace */}
      {renderPartWorkspace()}

      {/* 4. Bottom Navigation Strip (Live Synced with Parts & Questions!) */}
      <div className="bg-[#F8FAFC] border-t border-slate-200 px-3 sm:px-4 h-11 flex items-center gap-2 overflow-x-auto shrink-0">
        {exam.parts.map((p, idx) => {
          const isCurrent = idx === partIdx;
          return (
            <div
              key={`dock-p-${idx}`}
              className={`flex items-center gap-1 rounded-md border px-1.5 py-0.5 shrink-0 ${
                isCurrent ? 'bg-white border-slate-300' : 'border-transparent'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectPartAndQuestion(idx, 0)}
                className={`text-xs font-display font-bold px-1.5 py-0.5 cursor-pointer whitespace-nowrap ${
                  isCurrent ? 'text-[#4338CA]' : 'text-slate-500 hover:text-[#14213D]'
                }`}
              >
                Part {p.partNumber}
              </button>
              {isCurrent &&
                p.questions.map((q, qIdx) => {
                  const isActive = qIdx === safeQIdx;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => onSelectPartAndQuestion(idx, qIdx)}
                      aria-label={`Chuyển đến câu ${q.number}`}
                      className={`w-6 h-6 rounded border font-mono tabular-nums text-[11px] font-bold flex items-center justify-center transition cursor-pointer ${
                        isActive
                          ? 'bg-[#4338CA] text-white border-[#4338CA]'
                          : 'bg-white text-[#14213D] border-slate-300 hover:border-[#4338CA]'
                      }`}
                    >
                      {q.number}
                    </button>
                  );
                })}
            </div>
          );
        })}
      </div>
    </div>
  );
};
