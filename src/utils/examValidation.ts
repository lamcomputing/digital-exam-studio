import type { Exam, ExamPart, ExamQuestion } from '../types/exam.ts';

export interface ExamValidationIssue {
  id: string;
  partIdx: number;
  qIdx?: number;
  partNumber: number;
  questionNumber?: number;
  severity: 'error' | 'warning';
  message: string;
}

/**
 * Audits an exam draft in real time for FlexiQuiz-style authoring quality checks:
 * detects missing title, empty parts, missing MCQ answer keys, empty option text,
 * missing fill-in-the-blank answers, and unlinked {{gap:N}} markers in Cloze passages.
 */
export function validateExamForAuthoring(exam: Exam): ExamValidationIssue[] {
  const issues: ExamValidationIssue[] = [];

  if (!exam.title.trim()) {
    issues.push({
      id: 'exam-title',
      partIdx: 0,
      partNumber: 1,
      severity: 'error',
      message: 'Đề thi chưa có tiêu đề.',
    });
  }

  if (exam.parts.length === 0) {
    issues.push({
      id: 'exam-no-parts',
      partIdx: 0,
      partNumber: 1,
      severity: 'error',
      message: 'Đề thi cần ít nhất 1 phần (Part).',
    });
    return issues;
  }

  exam.parts.forEach((part, partIdx) => {
    if (part.questions.length === 0) {
      issues.push({
        id: `part-${partIdx}-empty`,
        partIdx,
        partNumber: part.partNumber,
        severity: 'error',
        message: `Part ${part.partNumber} chưa có câu hỏi nào.`,
      });
      return;
    }

    const isMcq =
      part.type === 'mcq_card_split' ||
      part.type === 'split_mcq' ||
      part.type === 'split_cloze_mcq' ||
      part.type === 'listening_mcq';
    const isFill = part.type === 'cloze_open' || part.type === 'listening_form';
    const isCloze = part.type === 'split_cloze_mcq' || part.type === 'cloze_open';
    const isWriting = part.type === 'writing' || part.type === 'writing_pictures';

    if (
      (part.type === 'listening_mcq' || part.type === 'listening_form') &&
      !(part.audioUrl || '').trim() &&
      !(exam.audioUrl || '').trim() &&
      !(part.audioScript || '').trim()
    ) {
      issues.push({
        id: `part-${partIdx}-no-audio`,
        partIdx,
        partNumber: part.partNumber,
        severity: 'warning',
        message: `Part ${part.partNumber} (Listening) chưa có file Audio/URL hoặc kịch bản để phát cho thí sinh.`,
      });
    }

    part.questions.forEach((q, qIdx) => {
      const qIsMcq =
        isMcq ||
        (part.type === 'free_form' &&
          (q.questionKind === 'mcq' || q.questionKind === 'true_false' || Boolean(q.options?.length)));
      const qIsFill =
        isFill || (part.type === 'free_form' && q.questionKind === 'short_answer');
      const qIsWriting =
        isWriting || (part.type === 'free_form' && q.questionKind === 'essay');

      if (qIsMcq) {
        const opts = q.options || [];
        if (opts.length < 2) {
          issues.push({
            id: `p${partIdx}-q${qIdx}-few-opts`,
            partIdx,
            qIdx,
            partNumber: part.partNumber,
            questionNumber: q.number,
            severity: 'error',
            message: `Câu ${q.number} cần ít nhất 2 lựa chọn trắc nghiệm.`,
          });
        }
        const emptyOpt = opts.find((o) => !o.text.trim());
        if (emptyOpt) {
          issues.push({
            id: `p${partIdx}-q${qIdx}-empty-opt`,
            partIdx,
            qIdx,
            partNumber: part.partNumber,
            questionNumber: q.number,
            severity: 'warning',
            message: `Câu ${q.number} có lựa chọn (${emptyOpt.key}) đang để trống nội dung.`,
          });
        }
        const validCorrect = q.correct && opts.some((o) => o.key === q.correct);
        if (!validCorrect) {
          issues.push({
            id: `p${partIdx}-q${qIdx}-no-correct`,
            partIdx,
            qIdx,
            partNumber: part.partNumber,
            questionNumber: q.number,
            severity: 'error',
            message: `Câu ${q.number} chưa chọn đáp án đúng.`,
          });
        }
        if (
          part.type === 'mcq_card_split' &&
          !q.cardImageDataUrl &&
          !(q.cardBody || '').trim()
        ) {
          issues.push({
            id: `p${partIdx}-q${qIdx}-no-stimulus`,
            partIdx,
            qIdx,
            partNumber: part.partNumber,
            questionNumber: q.number,
            severity: 'warning',
            message: `Câu ${q.number} (Part 1) chưa có ảnh Notice hoặc nội dung văn bản thẻ.`,
          });
        }
      }

      if (qIsFill) {
        const accepted = (q.correctList || []).filter((s) => s.trim().length > 0);
        if (accepted.length === 0) {
          issues.push({
            id: `p${partIdx}-q${qIdx}-no-fill-key`,
            partIdx,
            qIdx,
            partNumber: part.partNumber,
            questionNumber: q.number,
            severity: 'error',
            message: `Câu ${q.number} chưa có đáp án chấp nhận nào.`,
          });
        }
      }

      if (isCloze) {
        const template = part.passageTemplate || '';
        if (!template.includes(`{{gap:${q.number}}}`)) {
          issues.push({
            id: `p${partIdx}-q${qIdx}-missing-gap`,
            partIdx,
            qIdx,
            partNumber: part.partNumber,
            questionNumber: q.number,
            severity: 'warning',
            message: `Đoạn văn Cloze chưa chứa dấu chỗ trống {{gap:${q.number}}} cho Câu ${q.number}.`,
          });
        }
      }

      if (qIsWriting && !(q.prompt || '').trim()) {
        issues.push({
          id: `p${partIdx}-q${qIdx}-no-writing-prompt`,
          partIdx,
          qIdx,
          partNumber: part.partNumber,
          questionNumber: q.number,
          severity: 'warning',
          message: `Câu ${q.number} (Writing) chưa có đề bài hướng dẫn viết.`,
        });
      }
    });
  });

  return issues;
}

/**
 * Sequentially renumbers all Parts (1..P) and Questions (1..N) across the entire exam,
 * safely remapping {{gap:oldNum}} placeholders in Cloze passages and Listening Form rows.
 */
export function renumberExamQuestions(exam: Exam): Exam {
  let cursor = 1;
  const nextParts: ExamPart[] = exam.parts.map((part, pIdx) => {
    const numberMap = new Map<number, number>();
    const nextQuestions: ExamQuestion[] = part.questions.map((q) => {
      const nextNum = cursor++;
      numberMap.set(q.number, nextNum);
      return { ...q, number: nextNum };
    });

    // Remap {{gap:old}} -> {{gap:new}} using temporary tokens so overlapping numbers don't collide
    let nextTemplate = part.passageTemplate;
    if (nextTemplate && numberMap.size > 0) {
      nextTemplate = nextTemplate.replace(/\{\{gap:(\d+)\}\}/g, (match, rawNum) => {
        const mapped = numberMap.get(Number(rawNum));
        return mapped !== undefined ? `{{gap:${mapped}}}` : match;
      });
    }

    const nextFormRows =
      part.type === 'listening_form'
        ? nextQuestions.map((q) => ({
            label: q.prompt || `Field ${q.number}:`,
            qId: q.id,
            number: q.number,
          }))
        : part.formRows;

    return {
      ...part,
      partNumber: pIdx + 1,
      passageTemplate: nextTemplate,
      formRows: nextFormRows,
      questions: nextQuestions,
    };
  });

  return {
    ...exam,
    parts: nextParts,
  };
}

/**
 * Clones a question right after qIdx inside a Part with a unique ID and next question number.
 */
export function duplicateQuestionInPart(
  part: ExamPart,
  qIdx: number,
  nextNumber: number
): ExamPart {
  const source = part.questions[qIdx];
  if (!source) return part;

  const cloned: ExamQuestion = {
    ...(JSON.parse(JSON.stringify(source)) as ExamQuestion),
    id: `q-dup-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    number: nextNumber,
  };

  const nextQuestions = [
    ...part.questions.slice(0, qIdx + 1),
    cloned,
    ...part.questions.slice(qIdx + 1),
  ];

  let nextBlocks = part.blocks;
  if (part.type === 'free_form' && part.blocks) {
    const srcBlockIdx = part.blocks.findIndex(
      (b) => b.type === 'question' && b.qId === source.id
    );
    const dupBlock = {
      id: `blk-dup-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      type: 'question' as const,
      qId: cloned.id,
    };
    if (srcBlockIdx >= 0) {
      nextBlocks = [
        ...part.blocks.slice(0, srcBlockIdx + 1),
        dupBlock,
        ...part.blocks.slice(srcBlockIdx + 1),
      ];
    } else {
      nextBlocks = [...part.blocks, dupBlock];
    }
  }

  return {
    ...part,
    blocks: nextBlocks,
    questions: nextQuestions,
    formRows:
      part.type === 'listening_form'
        ? nextQuestions.map((q) => ({
            label: q.prompt || `Field ${q.number}:`,
            qId: q.id,
            number: q.number,
          }))
        : part.formRows,
  };
}
