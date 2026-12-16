import type {
  AnswerSource,
  Exam,
  ExamPart,
  ExamQuestion,
  FlattenedQuestion,
  PartScoreBreakdown,
  QuestionResultDetail,
  ScoreReport,
  WritingGradeInput,
} from '../types/exam';
import { sanitizeAudioUrl } from './audioHelper.ts';

const VALID_ANSWER_SOURCES = new Set<AnswerSource>([
  'printed',
  'ai_suggested',
  'admin_confirmed',
]);

/**
 * Returns true if a question is an essay/writing question without an objective answer key.
 */
export function isWritingQuestion(part: ExamPart, q: ExamQuestion): boolean {
  return (
    part.type === 'writing' ||
    part.type === 'writing_pictures' ||
    (part.type === 'free_form' && q.questionKind === 'essay')
  );
}

/**
 * Resolves a question's answerSource, applying legacy defaults when the field is absent:
 * - builtin & manual (and legacy imported): admin_confirmed
 * - scanned: ai_suggested
 */
export function resolveQuestionAnswerSource(
  q: ExamQuestion,
  examSource: Exam['source']
): AnswerSource {
  if (q.answerSource && VALID_ANSWER_SOURCES.has(q.answerSource)) {
    return q.answerSource;
  }
  if (examSource === 'scanned') {
    return 'ai_suggested';
  }
  return 'admin_confirmed';
}

/**
 * Normalizes answerSource across all objective questions in an exam so legacy exams
 * and newly submitted payloads carry explicit answer provenance.
 */
export function normalizeExamAnswerSources(exam: Exam): Exam {
  const src = exam.source ?? 'manual';
  return {
    ...exam,
    parts: exam.parts.map((part) => ({
      ...part,
      questions: part.questions.map((q) => {
        if (isWritingQuestion(part, q)) {
          return q;
        }
        return {
          ...q,
          answerSource: resolveQuestionAnswerSource(q, src),
        };
      }),
    })),
  };
}

export interface UnconfirmedAiQuestion {
  partIdx: number;
  partNumber: number;
  qIdx: number;
  questionId: string;
  number: number;
}

/**
 * Lists all objective questions whose answers are still AI-suggested and unconfirmed by an admin.
 */
export function findUnconfirmedAiQuestions(exam: Exam): UnconfirmedAiQuestion[] {
  const src = exam.source ?? 'manual';
  const unconfirmed: UnconfirmedAiQuestion[] = [];
  exam.parts.forEach((part, partIdx) => {
    part.questions.forEach((q, qIdx) => {
      if (isWritingQuestion(part, q)) return;
      if (resolveQuestionAnswerSource(q, src) === 'ai_suggested') {
        unconfirmed.push({
          partIdx,
          partNumber: part.partNumber,
          qIdx,
          questionId: q.id,
          number: q.number,
        });
      }
    });
  });
  return unconfirmed;
}

/**
 * Server- and client-shared guard: blocks publishing while any question remains ai_suggested.
 */
export function canPublishExam(
  exam: Exam
): { ok: true } | { ok: false; unconfirmedNumbers: number[]; error: string } {
  const unconfirmed = findUnconfirmedAiQuestions(exam);
  if (unconfirmed.length > 0) {
    const nums = unconfirmed.map((u) => u.number);
    return {
      ok: false,
      unconfirmedNumbers: nums,
      error: `Không thể phát hành đề thi khi vẫn còn ${nums.length} câu hỏi có đáp án AI đề xuất chưa được admin xác nhận (Câu ${nums.join(', ')}).`,
    };
  }
  return { ok: true };
}

/**
 * Counts words accurately for Writing tasks.
 */
export function countWords(input: string | undefined | null): number {
  if (!input) return 0;
  const trimmed = input.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

/**
 * Exam countdown display:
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
 * Maps objective percentage (0..1) onto a normalized 100 - 150 Score Scale and level band.
 */
export function calculateScoreScale(score: number, maxScore: number): {
  scale: number;
  band: string;
  grade: string;
} {
  const pct = maxScore > 0 ? Math.max(0, Math.min(1, score / maxScore)) : 0;
  const scale = Math.round(100 + pct * 50);

  if (scale >= 140) {
    return { scale, band: 'Band 4', grade: 'Grade A (Distinction)' };
  }
  if (scale >= 133) {
    return { scale, band: 'Band 3', grade: 'Grade B (Merit)' };
  }
  if (scale >= 120) {
    return { scale, band: 'Band 2', grade: 'Grade C (Pass)' };
  }
  return { scale, band: 'Band 1', grade: 'Below Pass' };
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

  const { scale, band, grade } = calculateScoreScale(score, maxScore);
  const now = new Date();
  const formattedDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes()
  ).padStart(2, '0')}`;

  return {
    id: `DEP-${Math.floor(100000 + Math.random() * 900000)}`,
    guestName: guestName.trim() || 'Guest Candidate',
    examId: exam.id,
    examTitle: exam.title,
    skill: exam.skill,
    score,
    maxScore,
    scale,
    cefr: `${band} · ${grade}`,
    durationSpentSec,
    partBreakdown,
    details,
    date: formattedDate,
  };
}

/**
 * Validates and applies teacher-entered Writing scores and feedback to a ScoreReport.
 * Recomputes per-part Writing totals while leaving objective scores untouched.
 */
export function applyTeacherWritingGrades(
  report: ScoreReport,
  grades: unknown,
  nowIso: string = new Date().toISOString()
): { ok: true; report: ScoreReport } | { ok: false; error: string } {
  if (!Array.isArray(grades) || grades.length === 0) {
    return { ok: false, error: 'Cần cung cấp ít nhất một điểm bài Writing để lưu.' };
  }

  const writingIds = new Set(
    report.details.filter((d) => d.type === 'writing').map((d) => d.questionId)
  );
  if (writingIds.size === 0) {
    return { ok: false, error: 'Báo cáo kết quả này không có bài Writing nào để chấm.' };
  }

  const validatedByQId = new Map<
    string,
    { score: number; maxScore: number; feedback: string }
  >();

  for (const rawItem of grades) {
    if (!rawItem || typeof rawItem !== 'object') {
      return { ok: false, error: 'Dữ liệu điểm Writing không hợp lệ.' };
    }
    const item = rawItem as Partial<WritingGradeInput>;
    const qId = typeof item.questionId === 'string' ? item.questionId.trim() : '';
    if (!qId || !writingIds.has(qId)) {
      return {
        ok: false,
        error: `Câu hỏi "${qId || '(trống)'}" không phải là bài Writing trong báo cáo này.`,
      };
    }

    const rawMax = item.maxScore === undefined ? 15 : Number(item.maxScore);
    if (!Number.isFinite(rawMax) || rawMax < 1 || rawMax > 100) {
      return {
        ok: false,
        error: 'Thang điểm tối đa của bài Writing phải nằm trong khoảng từ 1 đến 100.',
      };
    }
    const maxScore = Math.round(rawMax * 10) / 10;

    const rawScore = Number(item.score);
    if (!Number.isFinite(rawScore) || rawScore < 0 || rawScore > maxScore) {
      return {
        ok: false,
        error: `Điểm Writing phải là số hợp lệ từ 0 đến ${maxScore}.`,
      };
    }
    const score = Math.round(rawScore * 10) / 10;

    const feedback =
      typeof item.feedback === 'string' ? item.feedback.trim().slice(0, 2000) : '';

    validatedByQId.set(qId, { score, maxScore, feedback });
  }

  const updatedDetails: QuestionResultDetail[] = report.details.map((detail) => {
    if (detail.type !== 'writing') return detail;
    const entry = validatedByQId.get(detail.questionId);
    if (!entry) return detail;
    return {
      ...detail,
      teacherScore: entry.score,
      teacherMaxScore: entry.maxScore,
      teacherFeedback: entry.feedback,
      gradedAt: nowIso,
      writingStatus: `Đã chấm (${entry.score}/${entry.maxScore})`,
    };
  });

  const updatedBreakdown: PartScoreBreakdown[] = report.partBreakdown.map((part) => {
    if (!part.isWriting) return part;
    const partWritingDetails = updatedDetails.filter(
      (d) => d.type === 'writing' && d.partTitle === part.title
    );
    if (partWritingDetails.length === 0) return part;

    const allGraded = partWritingDetails.every(
      (d) => typeof d.teacherScore === 'number' && Number.isFinite(d.teacherScore)
    );
    if (!allGraded) {
      return {
        ...part,
        writingGraded: false,
      };
    }

    const totalScore =
      Math.round(
        partWritingDetails.reduce((acc, d) => acc + (d.teacherScore ?? 0), 0) * 10
      ) / 10;
    const totalMax =
      Math.round(
        partWritingDetails.reduce((acc, d) => acc + (d.teacherMaxScore ?? 15), 0) * 10
      ) / 10;

    return {
      ...part,
      writingGraded: true,
      writingScore: totalScore,
      writingMaxScore: totalMax,
    };
  });

  return {
    ok: true,
    report: {
      ...report,
      details: updatedDetails,
      partBreakdown: updatedBreakdown,
    },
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
 * into clean digital exam instructions.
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
    'Score Scale',
    'Performance Band',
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

    const preservedSource: NonNullable<Exam['source']> =
      item.source === 'scanned' ? 'scanned' : 'imported';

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

    const normalizedStatus: 'draft' | 'published' =
      item.status === 'published' ? 'published' : 'draft';

    const normalizedExam = normalizeExamAnswerSources({
      id: item.id && typeof item.id === 'string' ? item.id : `demo-import-${Date.now()}-${i}`,
      title: item.title.trim(),
      skill: item.skill,
      durationMinutes:
        typeof item.durationMinutes === 'number' && item.durationMinutes > 0
          ? item.durationMinutes
          : item.skill === 'listening'
            ? 35
            : 60,
      audioUrl: sanitizeAudioUrl(item.audioUrl),
      status: normalizedStatus,
      showAnswersAfterSubmit: Boolean(item.showAnswersAfterSubmit),
      source: preservedSource,
      createdAt: item.createdAt || new Date().toISOString().slice(0, 16).replace('T', ' '),
      parts: sanitizedParts,
    });

    validExams.push(normalizedExam);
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
