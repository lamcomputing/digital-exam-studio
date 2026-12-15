import type {
  Exam,
  FlattenedQuestion,
  PartScoreBreakdown,
  QuestionResultDetail,
  ScoreReport,
} from '../types/exam';
import { sanitizeAudioUrl } from './audioHelper.ts';

/**
 * Counts words accurately for Cambridge Writing Parts 6 & 7.
 */
export function countWords(input: string | undefined | null): number {
  if (!input) return 0;
  const trimmed = input.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

/**
 * Cambridge CEQ Inspera countdown display:
 * - Shows minutes only while > 60 seconds remain
 * - Shows seconds only during the final 60 seconds
 */
export function formatMinuteCountdown(remainingSec: number): string {
  const clamped = Math.max(0, Math.floor(remainingSec));
  if (clamped <= 60) {
    return `${clamped} sec left`;
  }
  const mins = Math.ceil(clamped / 60);
  return `${mins} min left`;
}

/**
 * Flattens all questions in an exam while keeping their parent part index and type.
 */
export function getAllQuestions(exam: Exam): FlattenedQuestion[] {
  const list: FlattenedQuestion[] = [];
  exam.parts.forEach((part, partIdx) => {
    part.questions.forEach((q) => {
      list.push({
        ...q,
        partIdx,
        partNumber: part.partNumber,
        partType: part.type,
      });
    });
  });
  return list;
}

/**
 * Maps objective percentage (0..1) onto the Cambridge English Scale for A2 Key (100 - 150).
 */
export function calculateCambridgeScale(score: number, maxScore: number): {
  scale: number;
  cefr: string;
  grade: string;
} {
  const pct = maxScore > 0 ? Math.max(0, Math.min(1, score / maxScore)) : 0;
  const scale = Math.round(100 + pct * 50);

  if (scale >= 140) {
    return { scale, cefr: 'B1', grade: 'Grade A (Distinction)' };
  }
  if (scale >= 133) {
    return { scale, cefr: 'A2', grade: 'Grade B (Merit)' };
  }
  if (scale >= 120) {
    return { scale, cefr: 'A2', grade: 'Grade C (Pass)' };
  }
  return { scale, cefr: 'A1', grade: 'Level A1 (Below A2)' };
}

/**
 * Automatically grades an exam submission and generates a detailed ScoreReport.
 */
export function gradeExam(
  exam: Exam,
  answers: Record<string, string>,
  guestName: string,
  durationSpentSec?: number
): ScoreReport {
  let score = 0;
  let maxScore = 0;
  const details: QuestionResultDetail[] = [];
  const partBreakdown: PartScoreBreakdown[] = [];

  exam.parts.forEach((part) => {
    const isPartWriting = part.type === 'writing' || part.type === 'writing_pictures';
    let pScore = 0;
    let pMax = 0;
    let writingPassed = true;
    let hasWritingQuestion = isPartWriting;

    part.questions.forEach((q) => {
      const rawAns = answers[q.id] ?? '';
      const trimmedAns = rawAns.trim();
      const isQuestionWriting =
        isPartWriting ||
        (part.type === 'free_form' &&
          (q.questionKind === 'essay' || (!q.correct && !(q.correctList && q.correctList.length > 0))));

      if (isQuestionWriting) {
        hasWritingQuestion = true;
        const wc = countWords(trimmedAns);
        const minW = q.minWords ?? 25;
        const passed = wc >= minW;
        if (!passed) writingPassed = false;
        details.push({
          questionId: q.id,
          number: q.number,
          partTitle: part.title,
          type: 'writing',
          userAns: trimmedAns || '(Chưa nhập bài viết)',
          wordCount: wc,
          minWords: minW,
          writingStatus: passed
            ? `Đạt yêu cầu độ dài (${wc}/${minW} từ)`
            : `Chưa đủ số từ tối thiểu (${wc}/${minW} từ)`,
          explanation: q.explanation,
        });
      } else {
        pMax += 1;
        maxScore += 1;
        let isCorrect = false;
        let expectedDisplay = '';
        let userDisplay = trimmedAns || '—';

        if (q.correct) {
          isCorrect = trimmedAns.toUpperCase() === q.correct.toUpperCase();
          const expectedOpt = q.options?.find(
            (o) => o.key.toUpperCase() === q.correct?.toUpperCase()
          );
          const userOpt = q.options?.find(
            (o) => o.key.toUpperCase() === trimmedAns.toUpperCase()
          );
          expectedDisplay = expectedOpt ? expectedOpt.text : q.correct;
          userDisplay = userOpt ? userOpt.text : trimmedAns || '—';
        } else if (q.correctList && q.correctList.length > 0) {
          const normalizedUser = trimmedAns.toLowerCase();
          isCorrect = q.correctList.some((c) => c.trim().toLowerCase() === normalizedUser);
          expectedDisplay = q.correctList.join(' / ');
        }

        if (isCorrect) {
          score += 1;
          pScore += 1;
        }

        details.push({
          questionId: q.id,
          number: q.number,
          partTitle: part.title,
          type: 'objective',
          userAns: userDisplay,
          expected: expectedDisplay,
          isCorrect,
          explanation: q.explanation,
        });
      }
    });

    const isPureWritingPart = isPartWriting || (pMax === 0 && hasWritingQuestion);
    partBreakdown.push({
      partNumber: part.partNumber,
      title: part.title,
      score: pScore,
      max: pMax,
      isWriting: isPureWritingPart,
      writingPassed: isPureWritingPart ? writingPassed : undefined,
    });
  });

  const { scale, cefr, grade } = calculateCambridgeScale(score, maxScore);
  const now = new Date();
  const formattedDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes()
  ).padStart(2, '0')}`;

  return {
    id: `CEQ-${Math.floor(100000 + Math.random() * 900000)}`,
    guestName: guestName.trim() || 'Guest Candidate',
    examId: exam.id,
    examTitle: exam.title,
    skill: exam.skill,
    score,
    maxScore,
    scale,
    cefr: `${cefr} · ${grade}`,
    durationSpentSec,
    partBreakdown,
    details,
    date: formattedDate,
  };
}

const PAPER_INSTRUCTION_PATTERNS: RegExp[] = [
  /for questions? \d+\s*[–-]\s*\d+,?\s*mark (?:the correct letter|your answers?)[^.]*on (?:the |your )?(?:separate )?answer sheet\.?/gi,
  /write your (?:answers?|email|story|letter|note) on (?:the |your )?(?:separate )?answer sheet\.?/gi,
  /mark (?:the correct letter|your answers?)[^.]*on (?:the |your )?(?:separate )?answer sheet\.?/gi,
  /transfer your answers? to (?:the |your )?(?:separate )?answer sheet\.?/gi,
  /use a pencil\.?/gi,
  /do not open this question paper until you are told to do so\.?/gi,
];

/**
 * Strips paper-exam instructions ("Write on your answer sheet", etc.) and converts them
 * into clean Cambridge Digital (Inspera CEQ) instructions.
 */
export function sanitizePaperInstruction(rawText: string): {
  cleaned: string;
  removedPhrases: string[];
} {
  if (!rawText) return { cleaned: '', removedPhrases: [] };

  let cleaned = rawText;
  const removedPhrases: string[] = [];

  for (const pattern of PAPER_INSTRUCTION_PATTERNS) {
    const matches = cleaned.match(pattern);
    if (matches) {
      matches.forEach((m) => removedPhrases.push(m.trim()));
      cleaned = cleaned.replace(pattern, '');
    }
  }

  // Replace "mark the correct letter A, B or C" with digital phrasing
  if (/mark the correct letter/i.test(cleaned)) {
    removedPhrases.push('mark the correct letter');
    cleaned = cleaned.replace(/mark the correct letter[^.]*\.?/gi, 'choose the correct answer.');
  }

  cleaned = cleaned
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+\./g, '.')
    .trim();

  if (!cleaned) {
    cleaned = 'For each question, choose the correct answer.';
  }

  return { cleaned, removedPhrases };
}

/**
 * Exports all Guest score reports to UTF-8 BOM RFC-4180 CSV string.
 */
export function resultsToCsv(results: ScoreReport[]): string {
  const headers = [
    'Report ID',
    'Candidate Name',
    'Exam Title',
    'Skill',
    'Objective Score',
    'Max Score',
    'Cambridge Scale',
    'CEFR Band',
    'Submitted At',
  ];

  const escapeCell = (val: string | number): string => {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = results.map((r) => [
    r.id,
    r.guestName,
    r.examTitle,
    r.skill,
    r.score,
    r.maxScore,
    r.scale,
    r.cefr,
    r.date,
  ]);

  const csvBody = [headers, ...rows]
    .map((row) => row.map(escapeCell).join(','))
    .join('\r\n');

  return `\uFEFF${csvBody}`;
}

/**
 * Validates imported JSON exam payload (single Exam or Exam[]).
 */
export function validateImportedExams(
  raw: unknown
): { ok: true; exams: Exam[] } | { ok: false; error: string } {
  const arr = Array.isArray(raw) ? raw : [raw];
  if (arr.length === 0) {
    return { ok: false, error: 'File JSON không chứa đề thi nào.' };
  }

  const validExams: Exam[] = [];
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i] as Partial<Exam> | null;
    if (!item || typeof item !== 'object') {
      return { ok: false, error: `Phần tử thứ ${i + 1} không phải là đối tượng đề thi hợp lệ.` };
    }
    if (!item.title || typeof item.title !== 'string') {
      return { ok: false, error: `Đề thi thứ ${i + 1} thiếu trường "title".` };
    }
    if (item.skill !== 'reading_writing' && item.skill !== 'listening') {
      return {
        ok: false,
        error: `Đề thi "${item.title}" có trường "skill" không hợp lệ (chỉ chấp nhận "reading_writing" hoặc "listening").`,
      };
    }
    if (!Array.isArray(item.parts) || item.parts.length === 0) {
      return { ok: false, error: `Đề thi "${item.title}" phải có ít nhất 1 Part.` };
    }

    const sanitizedParts = item.parts.map((p, pIdx) => ({
      ...p,
      partNumber: typeof p.partNumber === 'number' ? p.partNumber : pIdx + 1,
      rubricCode: p.rubricCode || `customPart${pIdx + 1}`,
      title: p.title || `Part ${pIdx + 1}`,
      instruction: sanitizePaperInstruction(p.instruction || '').cleaned,
      audioUrl: sanitizeAudioUrl(p.audioUrl),
      blocks: Array.isArray(p.blocks)
        ? p.blocks.map((blk) => ({
            ...blk,
            audioUrl: blk.audioUrl ? sanitizeAudioUrl(blk.audioUrl) : undefined,
          }))
        : p.blocks,
      questions: Array.isArray(p.questions) ? p.questions : [],
    }));

    validExams.push({
      id: item.id && typeof item.id === 'string' ? item.id : `ceq-import-${Date.now()}-${i}`,
      title: item.title.trim(),
      skill: item.skill,
      durationMinutes:
        typeof item.durationMinutes === 'number' && item.durationMinutes > 0
          ? item.durationMinutes
          : item.skill === 'listening'
            ? 35
            : 60,
      audioUrl: sanitizeAudioUrl(item.audioUrl),
      status: item.status === 'draft' ? 'draft' : 'published',
      showAnswersAfterSubmit: Boolean(item.showAnswersAfterSubmit),
      source: 'imported',
      createdAt: item.createdAt || new Date().toISOString().slice(0, 16).replace('T', ' '),
      parts: sanitizedParts,
    });
  }

  return { ok: true, exams: validExams };
}

export interface ExamNavTarget {
  partIdx: number;
  questionNumber: number | null;
}

/**
 * Computes the next or previous navigation target in ExamPlayer.
 * For single-question-per-screen Parts (Part 1 `mcq_card_split`), steps question-by-question
 * before crossing into the adjacent Part; stepping back into an `mcq_card_split` Part lands
 * on its final question so Prev/Next is strictly symmetrical.
 */
export function getAdjacentExamStep(
  exam: Exam,
  currentPartIdx: number,
  activeQuestionNumber: number | null,
  direction: 'prev' | 'next'
): ExamNavTarget | null {
  const part = exam.parts[currentPartIdx];
  if (!part) return null;

  const isSingleQuestionPart = part.type === 'mcq_card_split' && part.questions.length > 0;

  if (isSingleQuestionPart) {
    const curQIdx = Math.max(
      0,
      part.questions.findIndex((q) => q.number === activeQuestionNumber)
    );
    if (direction === 'next' && curQIdx < part.questions.length - 1) {
      return { partIdx: currentPartIdx, questionNumber: part.questions[curQIdx + 1].number };
    }
    if (direction === 'prev' && curQIdx > 0) {
      return { partIdx: currentPartIdx, questionNumber: part.questions[curQIdx - 1].number };
    }
  }

  const nextPartIdx = direction === 'next' ? currentPartIdx + 1 : currentPartIdx - 1;
  if (nextPartIdx < 0 || nextPartIdx >= exam.parts.length) {
    return null;
  }

  const targetPart = exam.parts[nextPartIdx];
  if (
    direction === 'prev' &&
    targetPart.type === 'mcq_card_split' &&
    targetPart.questions.length > 0
  ) {
    return {
      partIdx: nextPartIdx,
      questionNumber: targetPart.questions[targetPart.questions.length - 1].number,
    };
  }

  return {
    partIdx: nextPartIdx,
    questionNumber: targetPart.questions[0]?.number ?? null,
  };
}
