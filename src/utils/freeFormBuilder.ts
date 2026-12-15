import type {
  Exam,
  ExamPart,
  ExamQuestion,
  FreeFormBlock,
  FreeFormBlockType,
  FreeFormLayout,
  FreeFormQuestionKind,
} from '../types/exam.ts';
import { createEmptyQuestionForPart } from './examTemplates.ts';
import { renumberExamQuestions } from './examValidation.ts';

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
}

/**
 * Pure immutable array reorder helper used by drag-and-drop for Parts, Questions, and Free-Form Blocks.
 */
export function reorderArray<T>(items: T[], fromIdx: number, toIdx: number): T[] {
  if (
    fromIdx === toIdx ||
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= items.length ||
    toIdx >= items.length
  ) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

/**
 * Creates a typed question for a Free-Form Part (MCQ, True/False, Short Answer, or Essay).
 */
export function createFreeFormQuestion(
  kind: FreeFormQuestionKind,
  number: number
): ExamQuestion {
  const id = uid(`ffq-${number}`);

  if (kind === 'true_false') {
    return {
      id,
      number,
      questionKind: 'true_false',
      prompt: `Statement ${number}: Decide whether this statement is True or False.`,
      options: [
        { key: 'T', text: 'True' },
        { key: 'F', text: 'False' },
      ],
      correct: 'T',
    };
  }

  if (kind === 'short_answer') {
    return {
      id,
      number,
      questionKind: 'short_answer',
      prompt: `Question ${number}: Write a short answer.`,
      correctList: ['answer'],
    };
  }

  if (kind === 'essay') {
    return {
      id,
      number,
      questionKind: 'essay',
      prompt: `Question ${number}: Write your response below.`,
      minWords: 30,
      maxChars: 10000,
    };
  }

  // Default: MCQ
  return {
    id,
    number,
    questionKind: 'mcq',
    prompt: `Question ${number}: Choose the correct answer.`,
    options: [
      { key: 'A', text: 'Option 1' },
      { key: 'B', text: 'Option 2' },
      { key: 'C', text: 'Option 3' },
    ],
    correct: 'A',
  };
}

/**
 * Creates a brand-new Free-Form Part with a starter passage block (in split mode) and 1 MCQ question.
 */
export function createFreeFormPart(
  partNumber: number,
  startQuestionNumber: number,
  layout: FreeFormLayout = 'split'
): ExamPart {
  const starterQ = createFreeFormQuestion('mcq', startQuestionNumber);
  const blocks: FreeFormBlock[] = [];

  if (layout === 'split') {
    blocks.push({
      id: uid('blk-passage'),
      type: 'passage',
      title: 'Tài liệu / Bài đọc',
      content:
        'Nhập nội dung đoạn văn, thông báo hoặc câu chuyện tại đây. Bạn có thể kéo thả thêm khối ảnh, audio hoặc câu hỏi từ thanh công cụ bên trái.',
    });
  } else {
    blocks.push({
      id: uid('blk-heading'),
      type: 'heading',
      title: 'Hướng dẫn phần thi tự chọn',
      content: 'Hoàn thành các câu hỏi bên dưới theo đúng yêu cầu.',
    });
  }

  blocks.push({
    id: uid('blk-q'),
    type: 'question',
    qId: starterQ.id,
  });

  return {
    partNumber,
    rubricCode: `freeFormPart${partNumber}`,
    title: `Part ${partNumber} (Free-Form)`,
    instruction: 'Read the materials and answer each question below.',
    type: 'free_form',
    freeFormLayout: layout,
    blocks,
    questions: [starterQ],
  };
}

/**
 * Keeps `part.questions` strictly ordered to match the order of `question` blocks in `part.blocks`.
 */
export function syncFreeFormQuestionsWithBlocks(part: ExamPart): ExamPart {
  if (part.type !== 'free_form' || !part.blocks) return part;
  const qById = new Map(part.questions.map((q) => [q.id, q]));
  const orderedQuestions: ExamQuestion[] = [];
  const seen = new Set<string>();

  for (const blk of part.blocks) {
    if (blk.type === 'question' && blk.qId) {
      const q = qById.get(blk.qId);
      if (q && !seen.has(q.id)) {
        orderedQuestions.push(q);
        seen.add(q.id);
      }
    }
  }

  // Keep any unreferenced questions at the end safely
  for (const q of part.questions) {
    if (!seen.has(q.id)) {
      orderedQuestions.push(q);
    }
  }

  return { ...part, questions: orderedQuestions };
}

/**
 * Adds a modular content or question block to a Free-Form Part at an optional index.
 */
export function addBlockToFreeFormPart(
  part: ExamPart,
  blockType: FreeFormBlockType,
  questionKind: FreeFormQuestionKind = 'mcq',
  insertAtIndex?: number
): { part: ExamPart; createdBlockId: string; createdQuestionId?: string } {
  const existingBlocks = part.blocks ? [...part.blocks] : [];
  const existingQuestions = [...part.questions];
  const nextNum =
    existingQuestions.length > 0
      ? Math.max(...existingQuestions.map((q) => q.number)) + 1
      : 1;

  let newBlock: FreeFormBlock;
  let createdQuestion: ExamQuestion | undefined;

  if (blockType === 'question') {
    createdQuestion = createFreeFormQuestion(questionKind, nextNum);
    existingQuestions.push(createdQuestion);
    newBlock = {
      id: uid('blk-q'),
      type: 'question',
      qId: createdQuestion.id,
    };
  } else if (blockType === 'heading') {
    newBlock = {
      id: uid('blk-heading'),
      type: 'heading',
      title: 'Tiêu đề mục mới',
      content: 'Ghi chú hoặc yêu cầu phụ cho nhóm câu hỏi...',
    };
  } else if (blockType === 'image') {
    newBlock = {
      id: uid('blk-img'),
      type: 'image',
      title: 'Hình ảnh minh họa',
      caption: '',
    };
  } else if (blockType === 'audio') {
    newBlock = {
      id: uid('blk-audio'),
      type: 'audio',
      title: 'Audio Listening',
      audioScript: 'Speaker A: Good morning! Welcome to the station...',
    };
  } else {
    newBlock = {
      id: uid('blk-passage'),
      type: 'passage',
      title: 'Đoạn văn mới',
      content: 'Nhập nội dung đoạn văn hoặc hội thoại tại đây...',
    };
  }

  const targetIdx =
    insertAtIndex !== undefined && insertAtIndex >= 0 && insertAtIndex <= existingBlocks.length
      ? insertAtIndex
      : existingBlocks.length;

  existingBlocks.splice(targetIdx, 0, newBlock);

  const synced = syncFreeFormQuestionsWithBlocks({
    ...part,
    blocks: existingBlocks,
    questions: existingQuestions,
  });

  return {
    part: synced,
    createdBlockId: newBlock.id,
    createdQuestionId: createdQuestion?.id,
  };
}

/**
 * Removes a block from a Free-Form Part (and its linked question if it's a question block).
 */
export function removeBlockFromFreeFormPart(part: ExamPart, blockId: string): ExamPart {
  if (!part.blocks) return part;
  const target = part.blocks.find((b) => b.id === blockId);
  if (!target) return part;

  const nextBlocks = part.blocks.filter((b) => b.id !== blockId);
  const nextQuestions =
    target.type === 'question' && target.qId
      ? part.questions.filter((q) => q.id !== target.qId)
      : part.questions;

  return syncFreeFormQuestionsWithBlocks({
    ...part,
    blocks: nextBlocks,
    questions: nextQuestions,
  });
}

/**
 * Reorders blocks inside a Free-Form Part and renumbers the full exam seamlessly.
 */
export function reorderFreeFormBlocksAndSync(
  exam: Exam,
  partIdx: number,
  fromBlockIdx: number,
  toBlockIdx: number
): Exam {
  const part = exam.parts[partIdx];
  if (!part || part.type !== 'free_form' || !part.blocks) return exam;

  const nextBlocks = reorderArray(part.blocks, fromBlockIdx, toBlockIdx);
  const syncedPart = syncFreeFormQuestionsWithBlocks({ ...part, blocks: nextBlocks });
  const nextExam: Exam = {
    ...exam,
    parts: exam.parts.map((p, idx) => (idx === partIdx ? syncedPart : p)),
  };
  return renumberExamQuestions(nextExam);
}

/**
 * Reorders Parts via drag-and-drop and auto-renumbers all Parts (1..P) and Questions (1..N).
 */
export function reorderExamPartsAndSync(
  exam: Exam,
  fromPartIdx: number,
  toPartIdx: number
): Exam {
  const nextParts = reorderArray(exam.parts, fromPartIdx, toPartIdx);
  if (nextParts === exam.parts) return exam;
  return renumberExamQuestions({ ...exam, parts: nextParts });
}

/**
 * Reorders Questions inside any Part via drag-and-drop and auto-renumbers the full exam.
 * Also syncs Free-Form question blocks and Listening Form rows.
 */
export function reorderPartQuestionsAndSync(
  exam: Exam,
  partIdx: number,
  fromQIdx: number,
  toQIdx: number
): Exam {
  const part = exam.parts[partIdx];
  if (!part) return exam;

  const nextQs = reorderArray(part.questions, fromQIdx, toQIdx);
  if (nextQs === part.questions) return exam;

  let updatedPart: ExamPart = {
    ...part,
    questions: nextQs,
  };

  if (part.type === 'free_form' && part.blocks) {
    // Reorder only the question block slots in-place while keeping non-question blocks anchored
    const qBlockSlots: number[] = [];
    part.blocks.forEach((b, idx) => {
      if (b.type === 'question') qBlockSlots.push(idx);
    });
    const nextBlocks = [...part.blocks];
    qBlockSlots.forEach((slotIdx, i) => {
      const q = nextQs[i];
      if (q) {
        nextBlocks[slotIdx] = {
          ...nextBlocks[slotIdx],
          qId: q.id,
        };
      }
    });
    updatedPart = { ...updatedPart, blocks: nextBlocks };
  }

  const nextExam: Exam = {
    ...exam,
    parts: exam.parts.map((p, idx) => (idx === partIdx ? updatedPart : p)),
  };
  return renumberExamQuestions(nextExam);
}

/**
 * Single `− N +` question stepper action for any Part (both Cambridge Templates and Free-Form).
 * - delta = +1: appends 1 properly typed question (and syncs Cloze gap / Form row / Free-Form block)
 * - delta = -1: removes the last question (keeping at least 1 question in non-empty parts)
 * Automatically renumbers all questions sequentially across the exam.
 */
export function adjustPartQuestionCount(
  exam: Exam,
  partIdx: number,
  delta: 1 | -1
): Exam {
  const part = exam.parts[partIdx];
  if (!part) return exam;

  if (delta === -1) {
    if (part.questions.length <= 1) return exam;
    const removedQ = part.questions[part.questions.length - 1];
    const nextQuestions = part.questions.slice(0, -1);

    let updatedPart: ExamPart = {
      ...part,
      questions: nextQuestions,
    };

    if (part.type === 'free_form' && part.blocks) {
      updatedPart = {
        ...updatedPart,
        blocks: part.blocks.filter((b) => !(b.type === 'question' && b.qId === removedQ.id)),
      };
    } else if (
      (part.type === 'split_cloze_mcq' || part.type === 'cloze_open') &&
      part.passageTemplate
    ) {
      updatedPart = {
        ...updatedPart,
        passageTemplate: part.passageTemplate
          .replace(new RegExp(`\\s*\\{\\{gap:${removedQ.number}\\}\\}`, 'g'), '')
          .trim(),
      };
    }

    return renumberExamQuestions({
      ...exam,
      parts: exam.parts.map((p, idx) => (idx === partIdx ? updatedPart : p)),
    });
  }

  // delta === +1
  const allNums = exam.parts.flatMap((p) => p.questions.map((q) => q.number));
  const tempNextNum = allNums.length > 0 ? Math.max(...allNums) + 1 : 1;

  let updatedPart: ExamPart;

  if (part.type === 'free_form') {
    const lastKind =
      part.questions[part.questions.length - 1]?.questionKind || 'mcq';
    updatedPart = addBlockToFreeFormPart(part, 'question', lastKind).part;
  } else {
    const newQ = createEmptyQuestionForPart(part.type, tempNextNum);
    const nextQuestions = [...part.questions, newQ];
    updatedPart = {
      ...part,
      questions: nextQuestions,
      passageTemplate:
        part.type === 'split_cloze_mcq' || part.type === 'cloze_open'
          ? `${part.passageTemplate || ''} {{gap:${tempNextNum}}}`.trim()
          : part.passageTemplate,
    };
  }

  return renumberExamQuestions({
    ...exam,
    parts: exam.parts.map((p, idx) => (idx === partIdx ? updatedPart : p)),
  });
}
