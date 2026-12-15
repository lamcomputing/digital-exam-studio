import React, { useState } from 'react';
import {
  Bookmark,
  CheckCircle2,
  AlertCircle,
  FileText,
  Loader2,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { ExamPart, ExamQuestion, FreeFormBlock, ListeningFormRow } from '../types/exam';
import { countWords } from '../utils/examLogic';
import { detectWebSpeechSupport, sanitizeAudioUrl } from '../utils/audioHelper';
import { generateGeminiTtsAudio } from '../services/portalApi';
import { SplitPane } from './SplitPane';
import { StoryPicturesSvg } from './StoryPicturesSvg';

interface PartRendererProps {
  examId?: string;
  part: ExamPart;
  answers: Record<string, string>;
  flagged: Record<string, boolean>;
  activeQuestionNumber: number | null;
  onSelectAnswer: (questionId: string, value: string) => void;
  onToggleFlag: (questionId: string) => void;
  onFocusQuestion: (questionNumber: number) => void;
  onAddSelectionNote?: (quotedText: string) => void;
}

/**
 * Right-margin bookmark flag button.
 */
const PortalBookmarkButton: React.FC<{
  questionNumber: number;
  isFlagged: boolean;
  onToggle: () => void;
}> = ({ questionNumber, isFlagged, onToggle }) => (
  <button
    type="button"
    onClick={(e) => {
      e.stopPropagation();
      onToggle();
    }}
    aria-pressed={isFlagged}
    aria-label={isFlagged ? `Bỏ đánh dấu câu ${questionNumber}` : `Đánh dấu câu ${questionNumber}`}
    title={isFlagged ? `Bỏ đánh dấu câu ${questionNumber}` : `Flag question ${questionNumber}`}
    className={`inline-flex items-center justify-center w-8 h-8 rounded-md border transition shrink-0 cursor-pointer ${
      isFlagged
        ? 'bg-amber-300 text-slate-950 border-amber-500'
        : 'portal-option portal-muted hover:opacity-100'
    }`}
  >
    <Bookmark
      className="w-4 h-4"
      fill={isFlagged ? 'currentColor' : 'none'}
      aria-hidden="true"
    />
  </button>
);

/**
 * Question Order Number Badge.
 */
const PortalOrderBadge: React.FC<{
  number: number;
  active: boolean;
}> = ({ number, active }) => (
  <span
    className={`inline-flex items-center justify-center min-w-[28px] h-7 px-1.5 rounded border font-mono tabular-nums text-xs font-bold shrink-0 transition ${
      active ? 'portal-order-badge-active' : 'portal-order-badge'
    }`}
  >
    {number}
  </span>
);

/**
 * Clean MCQ option list without A/B/C letter prefixes before choices.
 */
const PortalRadioOptions: React.FC<{
  question: ExamQuestion;
  selectedKey: string;
  onSelect: (key: string) => void;
}> = ({ question, selectedKey, onSelect }) => {
  if (!question.options || question.options.length === 0) return null;

  return (
    <div
      role="radiogroup"
      aria-label={`Lựa chọn cho câu ${question.number}`}
      className="space-y-1.5 sm:space-y-2 pl-0 sm:pl-9"
    >
      {question.options.map((opt) => {
        const isSelected = selectedKey === opt.key;
        return (
          <label
            key={opt.key}
            className={`flex items-start gap-2.5 sm:gap-3 px-3 py-2 sm:px-3.5 sm:py-2.5 rounded-md border cursor-pointer transition text-sm sm:text-base ${
              isSelected ? 'portal-option-selected font-semibold' : 'portal-option'
            }`}
          >
            <input
              type="radio"
              name={`q-${question.id}`}
              value={opt.key}
              checked={isSelected}
              onChange={() => onSelect(opt.key)}
              className="mt-0.5 w-4 h-4 accent-[#4338CA] shrink-0"
            />
            <span className="leading-snug">{opt.text}</span>
          </label>
        );
      })}
    </div>
  );
};

/**
 * Helper to split passageTemplate around {{gap:N}} markers safely without dangerouslySetInnerHTML.
 */
function parseGapSegments(
  template: string
): Array<{ type: 'text'; value: string } | { type: 'gap'; num: number }> {
  const parts: Array<{ type: 'text'; value: string } | { type: 'gap'; num: number }> = [];
  const regex = /\{\{gap:(\d+)\}\}/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(template)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: 'text', value: template.slice(lastIndex, match.index) });
    }
    parts.push({ type: 'gap', num: Number(match[1]) });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < template.length) {
    parts.push({ type: 'text', value: template.slice(lastIndex) });
  }
  return parts;
}

const FreeFormAudioBlockCard: React.FC<{
  examId?: string;
  partNumber: number;
  block: FreeFormBlock;
}> = ({ examId, partNumber, block }) => {
  const safeUrl = sanitizeAudioUrl(block.audioUrl);
  const script = (block.audioScript || '').trim();
  const [geminiUrl, setGeminiUrl] = useState<string | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [showScript, setShowScript] = useState(false);

  const activeUrl = safeUrl || geminiUrl;

  const triggerGemini = async (prefix: string) => {
    if (!script) return;
    setNotice(`${prefix} Đang tạo giọng đọc AI...`);
    if (!examId) {
      setNotice(`${prefix} Bạn có thể mở Audio Script để tiếp tục.`);
      return;
    }
    setIsLoading(true);
    try {
      const res = await generateGeminiTtsAudio({
        examId,
        partNumber,
        blockId: block.id,
      });
      setGeminiUrl(res.url);
      setNotice('');
    } catch (err: unknown) {
      setNotice(
        err instanceof Error
          ? err.message
          : 'Không thể tạo giọng đọc AI. Bạn có thể mở Audio Script.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handlePlayTts = () => {
    if (!script) return;
    const support = detectWebSpeechSupport();
    if (!support.supported) {
      void triggerGemini(support.reason || 'Thiết bị không hỗ trợ Web Speech API.');
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(script);
      utter.lang = 'en-GB';
      utter.rate = 0.94;
      utter.onerror = () => {
        void triggerGemini('Giọng đọc trình duyệt gặp lỗi.');
      };
      window.speechSynthesis.speak(utter);
    } catch {
      void triggerGemini('Không thể phát giọng đọc trình duyệt.');
    }
  };

  return (
    <div className="portal-subtle border rounded-lg p-3.5 sm:p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Volume2 className="w-4 h-4 text-[#4338CA] shrink-0" aria-hidden="true" />
          <span className="font-display font-bold text-sm truncate">
            {block.title || 'Audio Recording'}
          </span>
        </div>

        {!activeUrl && script && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isLoading}
              onClick={handlePlayTts}
              className="portal-btn-primary inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-display font-bold whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              {isLoading && <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />}
              Nghe Audio
            </button>
            <button
              type="button"
              disabled={isLoading}
              onClick={() => void triggerGemini('Chuyển sang giọng đọc AI:')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-indigo-200 bg-indigo-50 text-[#4338CA] text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              Giọng AI
            </button>
          </div>
        )}
      </div>

      {activeUrl && (
        <audio
          controls
          preload="metadata"
          controlsList="nodownload"
          src={activeUrl}
          className="w-full h-9"
        />
      )}

      {notice && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-xs text-amber-900">
          <span>{notice}</span>
          {script && (
            <button
              type="button"
              onClick={() => setShowScript((v) => !v)}
              className="inline-flex items-center gap-1 font-display font-bold underline cursor-pointer shrink-0"
            >
              <FileText className="w-3 h-3" aria-hidden="true" />
              {showScript ? 'Ẩn Audio Script' : 'Mở Audio Script'}
            </button>
          )}
        </div>
      )}

      {showScript && script && (
        <div className="rounded-md bg-white border border-slate-200 p-3 text-xs leading-relaxed text-slate-800 whitespace-pre-line">
          {script}
        </div>
      )}
    </div>
  );
};

export const PartRenderer: React.FC<PartRendererProps> = ({
  examId,
  part,
  answers,
  flagged,
  activeQuestionNumber,
  onSelectAnswer,
  onToggleFlag,
  onFocusQuestion,
  onAddSelectionNote,
}) => {
  // 1. Reading Part 1: Single active Notice / Message / Sign (Left) + its own MCQ options without A/B/C (Right)
  if (part.type === 'mcq_card_split') {
    const activeQ =
      part.questions.find((q) => q.number === activeQuestionNumber) || part.questions[0];
    if (!activeQ) return null;

    const activeIdx = Math.max(
      0,
      part.questions.findIndex((q) => q.id === activeQ.id)
    );

    const leftContent = (
      <div className="space-y-2.5 sm:space-y-4">
        <div className="flex items-center justify-between border-b border-slate-300/50 pb-1.5 sm:pb-2 text-xs font-semibold portal-muted">
          <div className="flex items-center gap-2">
            <PortalOrderBadge number={activeQ.number} active />
            <span className="font-display font-bold tracking-wide uppercase">
              {activeQ.cardTitle || `Notice ${activeQ.number}`}
            </span>
          </div>
          <span className="font-mono tabular-nums">
            {activeIdx + 1}/{part.questions.length}
          </span>
        </div>

        <div className="portal-subtle border rounded-lg p-3.5 sm:p-5">
          {activeQ.cardImageDataUrl ? (
            <div className="flex justify-center">
              <div className="inline-block bg-white p-1.5 sm:p-2 rounded-md border border-slate-200">
                <img
                  src={activeQ.cardImageDataUrl}
                  alt={`Hình ảnh đề bài câu ${activeQ.number}`}
                  className="max-w-full max-h-[210px] sm:max-h-[440px] h-auto rounded object-contain"
                />
              </div>
            </div>
          ) : (
            <div className="font-mono text-xs sm:text-sm leading-relaxed whitespace-pre-line">
              {activeQ.cardBody}
            </div>
          )}
        </div>
      </div>
    );

    const rightContent = (
      <div id={`question-card-${activeQ.number}`} className="space-y-3 sm:space-y-4">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2">
            <PortalOrderBadge number={activeQ.number} active />
            <h3 className="font-display font-bold text-sm sm:text-base leading-snug pt-0.5">
              {activeQ.prompt || `Choose the correct answer for notice ${activeQ.number}.`}
            </h3>
          </div>
          <PortalBookmarkButton
            questionNumber={activeQ.number}
            isFlagged={Boolean(flagged[activeQ.id])}
            onToggle={() => onToggleFlag(activeQ.id)}
          />
        </div>

        <PortalRadioOptions
          question={activeQ}
          selectedKey={answers[activeQ.id] || ''}
          onSelect={(key) => onSelectAnswer(activeQ.id, key)}
        />
      </div>
    );

    return (
      <SplitPane
        leftKey={`part-${part.partNumber}-q-${activeQ.number}`}
        leftContent={leftContent}
        rightContent={rightContent}
        mobileLayout="stacked"
        onAddSelectionNote={onAddSelectionNote}
      />
    );
  }

  // 2. Reading Part 2 & Part 3: Passage on Left + Accordion MCQ on Right
  if (part.type === 'split_mcq') {
    const leftContent = (
      <article className="space-y-4 leading-[1.78] max-w-[65ch]">
        {part.passageTitle && (
          <h2 className="font-display text-2xl font-extrabold tracking-tight">
            {part.passageTitle}
          </h2>
        )}
        {part.passageBlocks && part.passageBlocks.length > 0 ? (
          <div className="space-y-5">
            {part.passageBlocks.map((block, bIdx) => (
              <div
                key={bIdx}
                className={
                  block.heading ? 'portal-subtle border rounded-lg p-4 space-y-2.5' : 'space-y-4'
                }
              >
                {block.heading && (
                  <h3 className="font-display font-bold text-base tracking-tight">
                    {block.heading}
                  </h3>
                )}
                {block.paragraphs.map((para, pIdx) => (
                  <p key={pIdx} className="leading-[1.78]">
                    {para}
                  </p>
                ))}
              </div>
            ))}
          </div>
        ) : (
          part.passageTemplate && (
            <div className="whitespace-pre-line leading-[1.78]">{part.passageTemplate}</div>
          )
        )}
      </article>
    );

    const rightContent = (
      <div className="divide-y divide-slate-300/50">
        {part.questions.map((q) => {
          const isFocused = activeQuestionNumber === q.number;
          return (
            <div
              key={q.id}
              id={`question-card-${q.number}`}
              onClick={() => onFocusQuestion(q.number)}
              className="py-5 first:pt-0 space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <PortalOrderBadge number={q.number} active={isFocused} />
                  <h3 className="font-display font-bold leading-snug pt-0.5">{q.prompt}</h3>
                </div>
                <PortalBookmarkButton
                  questionNumber={q.number}
                  isFlagged={Boolean(flagged[q.id])}
                  onToggle={() => onToggleFlag(q.id)}
                />
              </div>
              {q.cardImageDataUrl && (
                <div className="pl-8">
                  <div className="bg-white rounded-md border border-slate-200 p-2 inline-block shadow-xs">
                    <img
                      src={q.cardImageDataUrl}
                      alt={`Question ${q.number} visual`}
                      className="max-h-[220px] w-auto object-contain rounded-xs"
                    />
                  </div>
                </div>
              )}
              <PortalRadioOptions
                question={q}
                selectedKey={answers[q.id] || ''}
                onSelect={(key) => {
                  onFocusQuestion(q.number);
                  onSelectAnswer(q.id, key);
                }}
              />
            </div>
          );
        })}
      </div>
    );

    return (
      <SplitPane
        leftKey={`part-${part.partNumber}`}
        leftContent={leftContent}
        rightContent={rightContent}
        mobileLayout="tabs"
        mobileLeftLabel="Bài đọc"
        mobileRightLabel={`Câu hỏi (${part.questions.length})`}
        onAddSelectionNote={onAddSelectionNote}
      />
    );
  }

  // 3. Reading Part 4 (MC Cloze): Clickable numbered gaps [19]..[24] on Left -> Options on Right
  if (part.type === 'split_cloze_mcq') {
    const activeQ =
      part.questions.find((q) => q.number === activeQuestionNumber) || part.questions[0];
    const segments = parseGapSegments(part.passageTemplate || '');

    const leftContent = (
      <article className="space-y-4 max-w-[65ch]">
        {part.passageTitle && (
          <h2 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight">
            {part.passageTitle}
          </h2>
        )}
        <div className="leading-[2.1] whitespace-pre-line">
          {segments.map((seg, idx) => {
            if (seg.type === 'text') {
              return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
            }
            const gapQ = part.questions.find((q) => q.number === seg.num);
            const selectedKey = gapQ ? answers[gapQ.id] : '';
            const selectedText = gapQ?.options?.find((o) => o.key === selectedKey)?.text;
            const isSelectedGap = activeQ?.number === seg.num;

            return (
              <button
                key={idx}
                type="button"
                onClick={() => onFocusQuestion(seg.num)}
                aria-label={`Chọn chỗ trống số ${seg.num}`}
                className={`inline-flex items-center gap-1 mx-1 px-2 py-0.5 rounded border font-mono text-xs font-bold align-baseline transition cursor-pointer ${
                  selectedText
                    ? 'portal-gap-filled'
                    : 'bg-amber-100 text-slate-950 border-amber-400 hover:bg-amber-200'
                } ${isSelectedGap ? 'portal-subq-active' : ''}`}
              >
                <span>[{seg.num}]</span>
                {selectedText && <span className="font-sans font-semibold">{selectedText}</span>}
              </button>
            );
          })}
        </div>
      </article>
    );

    const rightContent = activeQ ? (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-300/50">
          <div className="flex items-center gap-2.5">
            <PortalOrderBadge number={activeQ.number} active />
            <h3 className="font-display font-bold text-base leading-tight">
              Question {activeQ.number}
            </h3>
          </div>
          <PortalBookmarkButton
            questionNumber={activeQ.number}
            isFlagged={Boolean(flagged[activeQ.id])}
            onToggle={() => onToggleFlag(activeQ.id)}
          />
        </div>

        <PortalRadioOptions
          question={activeQ}
          selectedKey={answers[activeQ.id] || ''}
          onSelect={(key) => onSelectAnswer(activeQ.id, key)}
        />
      </div>
    ) : null;

    return (
      <SplitPane
        leftKey={`part-${part.partNumber}-cloze`}
        leftContent={leftContent}
        rightContent={rightContent}
        mobileLayout="tabs"
        mobileLeftLabel="Đoạn văn"
        mobileRightLabel={activeQ ? `Câu ${activeQ.number}` : 'Đáp án'}
        onAddSelectionNote={onAddSelectionNote}
      />
    );
  }

  // 4. Reading Part 5 (Open Cloze): Direct 1-word inline input inside paragraph
  if (part.type === 'cloze_open') {
    const segments = parseGapSegments(part.passageTemplate || '');

    return (
      <div className="flex-1 overflow-y-auto portal-surface px-6 sm:px-10 py-8">
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-300/50 pb-4">
            <div>
              {part.passageTitle && (
                <h2 className="font-display text-2xl font-extrabold tracking-tight">
                  {part.passageTitle}
                </h2>
              )}
              {part.passageHeaderMeta && (
                <p className="text-xs font-mono portal-muted mt-1">{part.passageHeaderMeta}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {part.questions.map((q) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => onToggleFlag(q.id)}
                  aria-pressed={Boolean(flagged[q.id])}
                  aria-label={`Đánh dấu câu ${q.number}`}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-xs font-mono font-bold transition cursor-pointer ${
                    flagged[q.id]
                      ? 'bg-amber-300 text-slate-950 border-amber-500'
                      : 'portal-option portal-muted'
                  }`}
                >
                  <Bookmark
                    className="w-3 h-3"
                    fill={flagged[q.id] ? 'currentColor' : 'none'}
                    aria-hidden="true"
                  />
                  {q.number}
                </button>
              ))}
            </div>
          </div>

          <div className="leading-[2.35] whitespace-pre-line">
            {segments.map((seg, idx) => {
              if (seg.type === 'text') {
                return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
              }
              const q = part.questions.find((item) => item.number === seg.num);
              if (!q) return null;
              const val = answers[q.id] || '';
              return (
                <span key={idx} className="inline-flex items-center mx-1 align-baseline">
                  <span className="text-xs font-mono font-bold portal-muted mr-1">({q.number})</span>
                  <input
                    type="text"
                    value={val}
                    aria-label={`Ô nhập đáp án câu ${q.number} (1 từ)`}
                    placeholder="1 word"
                    onFocus={() => onFocusQuestion(q.number)}
                    onChange={(e) => {
                      const cleaned = e.target.value.replace(/\s+/g, '');
                      onSelectAnswer(q.id, cleaned);
                    }}
                    className="portal-input w-28 px-2.5 py-0.5 border-2 rounded text-center font-semibold outline-none focus:border-[#4338CA]"
                  />
                </span>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // 5 & 6. Writing Part 6 (>= 25 words) & Part 7 (>= 35 words + 3 story pictures)
  if (part.type === 'writing' || part.type === 'writing_pictures') {
    const q = part.questions[0];
    if (!q) return null;
    const text = answers[q.id] || '';
    const wc = countWords(text);
    const minWords = q.minWords ?? (part.type === 'writing_pictures' ? 35 : 25);
    const meetsMin = wc >= minWords;

    const leftContent = (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <PortalOrderBadge number={q.number} active />
            <h2 className="font-display font-bold text-base">Question {q.number}</h2>
          </div>
          <PortalBookmarkButton
            questionNumber={q.number}
            isFlagged={Boolean(flagged[q.id])}
            onToggle={() => onToggleFlag(q.id)}
          />
        </div>
        <div className="portal-subtle border rounded-lg p-4 whitespace-pre-line leading-[1.75]">
          {q.prompt}
        </div>
        {part.type === 'writing_pictures' &&
          (part.storyImages && part.storyImages.length > 0 ? (
            <div
              className={`grid gap-3 ${
                part.storyImages.length === 1
                  ? 'grid-cols-1'
                  : part.storyImages.length === 2
                    ? 'grid-cols-1 sm:grid-cols-2'
                    : 'grid-cols-1 sm:grid-cols-3'
              }`}
            >
              {part.storyImages.map((imgUrl, idx) => (
                <figure
                  key={idx}
                  className="bg-white border border-slate-200 rounded-lg p-2 space-y-1.5 shadow-xs"
                >
                  <img
                    src={imgUrl}
                    alt={`Bức tranh minh họa số ${idx + 1}`}
                    className="w-full h-auto rounded object-contain bg-white"
                  />
                  {part.storyImages!.length > 1 && (
                    <figcaption className="text-center font-mono text-[11px] font-bold text-slate-600">
                      Picture {idx + 1}
                    </figcaption>
                  )}
                </figure>
              ))}
            </div>
          ) : (
            <StoryPicturesSvg />
          ))}
      </div>
    );

    const rightContent = (
      <div className="flex flex-col h-full min-h-[360px] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`writing-area-${q.id}`} className="font-display font-bold text-sm">
            Trình soạn thảo bài viết (Writing Editor)
          </label>
          <span className="text-xs portal-muted font-mono tabular-nums">
            Tối thiểu: {minWords} words
          </span>
        </div>

        <textarea
          id={`writing-area-${q.id}`}
          value={text}
          maxLength={q.maxChars || 10000}
          spellCheck={false}
          onFocus={() => onFocusQuestion(q.number)}
          onChange={(e) => onSelectAnswer(q.id, e.target.value)}
          placeholder="Write your answer here..."
          className="portal-input flex-1 w-full min-h-[260px] border rounded-md p-4 leading-relaxed outline-none resize-none focus:border-[#4338CA]"
        />

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div
            data-testid="writing-word-count"
            className="font-mono tabular-nums text-sm font-bold"
          >
            Words: {wc}
          </div>

          <div className="flex items-center gap-1.5 text-xs font-semibold">
            {meetsMin ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-500" aria-hidden="true" />
                <span className="text-emerald-600">Đã đạt yêu cầu số từ tối thiểu</span>
              </>
            ) : (
              <>
                <AlertCircle className="w-4 h-4 text-amber-500" aria-hidden="true" />
                <span className="portal-muted">
                  Cần thêm {minWords - wc} từ để đạt chuẩn {minWords} từ
                </span>
              </>
            )}
          </div>
        </div>
      </div>
    );

    return (
      <SplitPane
        leftKey={`part-${part.partNumber}-writing`}
        leftContent={leftContent}
        rightContent={rightContent}
        highlightEnabled={part.type === 'writing'}
        mobileLayout="tabs"
        mobileLeftLabel="Đề bài"
        mobileRightLabel="Viết bài"
        onAddSelectionNote={onAddSelectionNote}
      />
    );
  }

  // 7a. Listening MCQ
  if (part.type === 'listening_mcq') {
    return (
      <div className="flex-1 overflow-y-auto portal-surface px-6 sm:px-10 py-6">
        <div className="max-w-3xl mx-auto divide-y divide-slate-300/50 pb-6">
          {part.questions.map((q) => {
            const isFocused = activeQuestionNumber === q.number;
            return (
              <div
                key={q.id}
                id={`question-card-${q.number}`}
                onClick={() => onFocusQuestion(q.number)}
                className="py-5 first:pt-0 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <PortalOrderBadge number={q.number} active={isFocused} />
                    <h3 className="font-display font-bold pt-0.5">{q.prompt}</h3>
                  </div>
                  <PortalBookmarkButton
                    questionNumber={q.number}
                    isFlagged={Boolean(flagged[q.id])}
                    onToggle={() => onToggleFlag(q.id)}
                  />
                </div>
                {q.cardImageDataUrl && (
                  <div className="pl-9">
                    <div className="inline-block bg-white p-2 rounded-md border border-slate-200">
                      <img
                        src={q.cardImageDataUrl}
                        alt={`Hình minh họa Listening câu ${q.number}`}
                        className="max-w-full max-h-56 h-auto rounded object-contain"
                      />
                    </div>
                  </div>
                )}
                <PortalRadioOptions
                  question={q}
                  selectedKey={answers[q.id] || ''}
                  onSelect={(key) => {
                    onFocusQuestion(q.number);
                    onSelectAnswer(q.id, key);
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // 7b. Listening Form Completion
  if (part.type === 'listening_form') {
    const rows: ListeningFormRow[] =
      part.formRows && part.formRows.length > 0
        ? part.formRows
        : part.questions.map((q) => ({
            label: q.prompt || `Question ${q.number}:`,
            qId: q.id,
            number: q.number,
          }));

    return (
      <div className="flex-1 overflow-y-auto portal-surface px-6 sm:px-10 py-6">
        <div className="portal-subtle border rounded-lg p-6 sm:p-8 max-w-3xl mx-auto space-y-4">
          {part.formTitle && (
            <h2 className="font-display text-lg font-extrabold text-center border-b border-slate-300/50 pb-3">
              {part.formTitle}
            </h2>
          )}
          <div className="divide-y divide-slate-300/40">
            {rows.map((row, idx) => (
              <div
                key={idx}
                className="py-3 grid grid-cols-1 sm:grid-cols-12 items-center gap-3"
              >
                <div className="sm:col-span-5 font-display font-bold text-sm">{row.label}</div>
                <div className="sm:col-span-7 flex flex-wrap items-center justify-between gap-2">
                  {row.staticText ? (
                    <span className="text-sm">{row.staticText}</span>
                  ) : row.qId ? (
                    <>
                      <div className="flex items-center gap-2 text-sm">
                        {row.prefix && <span>{row.prefix}</span>}
                        <input
                          type="text"
                          value={answers[row.qId] || ''}
                          aria-label={`Ô nhập đáp án Listening câu ${row.number}`}
                          placeholder={`(${row.number})`}
                          onFocus={() => row.number && onFocusQuestion(row.number)}
                          onChange={(e) => onSelectAnswer(row.qId!, e.target.value)}
                          className="portal-input w-36 px-2.5 py-1 border-2 rounded font-semibold outline-none focus:border-[#4338CA]"
                        />
                        {row.suffix && <span>{row.suffix}</span>}
                      </div>
                      {row.number && (
                        <PortalBookmarkButton
                          questionNumber={row.number}
                          isFlagged={Boolean(flagged[row.qId])}
                          onToggle={() => onToggleFlag(row.qId!)}
                        />
                      )}
                    </>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // 8. Free-Form Custom Part (Single or 2-Column Split Layout)
  if (part.type === 'free_form') {
    const blocks: FreeFormBlock[] =
      part.blocks && part.blocks.length > 0
        ? part.blocks
        : part.questions.map((q) => ({
            id: `auto-blk-${q.id}`,
            type: 'question' as const,
            qId: q.id,
          }));

    const qMap = new Map(part.questions.map((q) => [q.id, q]));

    const renderFreeFormBlock = (blk: FreeFormBlock) => {
      if (blk.type === 'heading') {
        return (
          <div key={blk.id} className="space-y-1">
            {blk.title && (
              <h2 className="font-display text-lg sm:text-xl font-extrabold tracking-tight">
                {blk.title}
              </h2>
            )}
            {blk.content && <p className="text-sm portal-muted leading-relaxed">{blk.content}</p>}
          </div>
        );
      }

      if (blk.type === 'passage') {
        return (
          <article key={blk.id} className="portal-subtle border rounded-lg p-4 sm:p-5 space-y-2.5">
            {blk.title && (
              <h3 className="font-display font-bold text-base tracking-tight">{blk.title}</h3>
            )}
            <div className="text-sm sm:text-base leading-[1.75] whitespace-pre-line">
              {blk.content}
            </div>
          </article>
        );
      }

      if (blk.type === 'image') {
        return (
          <figure key={blk.id} className="portal-subtle border rounded-lg p-3.5 sm:p-4 space-y-2">
            {blk.title && (
              <div className="font-display font-bold text-xs uppercase tracking-wide portal-muted">
                {blk.title}
              </div>
            )}
            {blk.imageDataUrl ? (
              <div className="flex justify-center">
                <div className="inline-block bg-white p-1.5 rounded border border-slate-200">
                  <img
                    src={blk.imageDataUrl}
                    alt={blk.caption || blk.title || 'Hình ảnh đề thi'}
                    className="max-w-full max-h-[340px] h-auto rounded object-contain"
                  />
                </div>
              </div>
            ) : (
              <div className="py-6 text-center text-xs portal-muted border border-dashed rounded">
                Chưa có hình ảnh đính kèm
              </div>
            )}
            {blk.caption && (
              <figcaption className="text-xs portal-muted text-center">{blk.caption}</figcaption>
            )}
          </figure>
        );
      }

      if (blk.type === 'audio') {
        return (
          <FreeFormAudioBlockCard
            key={blk.id}
            examId={examId}
            partNumber={part.partNumber}
            block={blk}
          />
        );
      }

      // blk.type === 'question'
      const q = blk.qId ? qMap.get(blk.qId) : undefined;
      if (!q) return null;
      const isFocused = activeQuestionNumber === q.number;
      const kind =
        q.questionKind ||
        (q.options && q.options.length > 0
          ? 'mcq'
          : q.correctList && q.correctList.length > 0
            ? 'short_answer'
            : 'essay');

      if (kind === 'essay') {
        const text = answers[q.id] || '';
        const wc = countWords(text);
        const minW = q.minWords ?? 25;
        const meetsMin = wc >= minW;
        return (
          <div
            key={blk.id}
            id={`question-card-${q.number}`}
            onClick={() => onFocusQuestion(q.number)}
            className="space-y-3"
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <PortalOrderBadge number={q.number} active={isFocused} />
                <p className="font-display font-bold text-sm sm:text-base leading-snug pt-0.5 whitespace-pre-line">
                  {q.prompt || `Question ${q.number}`}
                </p>
              </div>
              <PortalBookmarkButton
                questionNumber={q.number}
                isFlagged={Boolean(flagged[q.id])}
                onToggle={() => onToggleFlag(q.id)}
              />
            </div>
            <div className="pl-0 sm:pl-9 space-y-2">
              <textarea
                rows={6}
                value={text}
                onFocus={() => onFocusQuestion(q.number)}
                onChange={(e) => onSelectAnswer(q.id, e.target.value)}
                placeholder="Write your response here..."
                className="portal-input w-full border rounded-md p-3 text-sm sm:text-base leading-relaxed outline-none focus:border-[#4338CA]"
              />
              <div className="flex items-center justify-between text-xs font-mono tabular-nums portal-muted">
                <span>Words: {wc}</span>
                <span className={meetsMin ? 'text-teal-600 font-bold' : ''}>
                  {meetsMin ? (
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Đạt tối thiểu {minW} từ
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      Tối thiểu {minW} từ
                    </span>
                  )}
                </span>
              </div>
            </div>
          </div>
        );
      }

      if (kind === 'short_answer') {
        return (
          <div
            key={blk.id}
            id={`question-card-${q.number}`}
            onClick={() => onFocusQuestion(q.number)}
            className="space-y-2.5"
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <PortalOrderBadge number={q.number} active={isFocused} />
                <p className="font-display font-bold text-sm sm:text-base leading-snug pt-0.5">
                  {q.prompt || `Question ${q.number}`}
                </p>
              </div>
              <PortalBookmarkButton
                questionNumber={q.number}
                isFlagged={Boolean(flagged[q.id])}
                onToggle={() => onToggleFlag(q.id)}
              />
            </div>
            <div className="pl-0 sm:pl-9">
              <input
                type="text"
                value={answers[q.id] || ''}
                onFocus={() => onFocusQuestion(q.number)}
                onChange={(e) => onSelectAnswer(q.id, e.target.value)}
                aria-label={`Nhập câu trả lời câu ${q.number}`}
                placeholder="Nhập câu trả lời..."
                className="portal-input w-full sm:max-w-md px-3 py-2 border-2 rounded-md text-sm sm:text-base font-semibold outline-none focus:border-[#4338CA]"
              />
            </div>
          </div>
        );
      }

      // MCQ or True/False
      return (
        <div
          key={blk.id}
          id={`question-card-${q.number}`}
          onClick={() => onFocusQuestion(q.number)}
          className="space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5">
              <PortalOrderBadge number={q.number} active={isFocused} />
              <p className="font-display font-bold text-sm sm:text-base leading-snug pt-0.5">
                {q.prompt || `Question ${q.number}`}
              </p>
            </div>
            <PortalBookmarkButton
              questionNumber={q.number}
              isFlagged={Boolean(flagged[q.id])}
              onToggle={() => onToggleFlag(q.id)}
            />
          </div>
          <PortalRadioOptions
            question={q}
            selectedKey={answers[q.id] || ''}
            onSelect={(key) => {
              onFocusQuestion(q.number);
              onSelectAnswer(q.id, key);
            }}
          />
        </div>
      );
    };

    const stimulusBlocks = blocks.filter((b) => b.type !== 'question');
    const questionBlocks = blocks.filter((b) => b.type === 'question');

    if (part.freeFormLayout === 'split' && stimulusBlocks.length > 0) {
      return (
        <SplitPane
          leftKey={`freeform-part-${part.partNumber}`}
          leftContent={
            <div className="space-y-4">{stimulusBlocks.map((b) => renderFreeFormBlock(b))}</div>
          }
          rightContent={
            <div className="space-y-6">{questionBlocks.map((b) => renderFreeFormBlock(b))}</div>
          }
          mobileLayout="tabs"
          mobileLeftLabel="Tài liệu"
          mobileRightLabel={`Câu hỏi (${questionBlocks.length})`}
          onAddSelectionNote={onAddSelectionNote}
        />
      );
    }

    return (
      <div className="flex-1 overflow-y-auto portal-surface px-4 sm:px-8 py-5 sm:py-6">
        <div className="max-w-3xl mx-auto space-y-6">
          {blocks.map((b) => renderFreeFormBlock(b))}
        </div>
      </div>
    );
  }

  return null;
};
