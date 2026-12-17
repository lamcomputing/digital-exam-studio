import type { Exam, ExamPart, ExamQuestion, ExamSkill, PartType } from '../types/exam.ts';

export const PART_TYPE_META: Array<{
  type: PartType;
  skill: ExamSkill;
  label: string;
  defaultTitle: string;
  defaultInstruction: string;
  rubricCode: string;
}> = [
  {
    type: 'mcq_card_split',
    skill: 'reading_writing',
    label: 'Reading Part 1 · Notice/Message + MCQ',
    defaultTitle: 'Part 1 (Notices & Messages)',
    defaultInstruction: 'For each question, choose the correct answer.',
    rubricCode: 'demoRwPart1',
  },
  {
    type: 'split_mcq',
    skill: 'reading_writing',
    label: 'Reading Part 2/3 · Bài đọc + Trắc nghiệm',
    defaultTitle: 'Part 2 (Reading Comprehension)',
    defaultInstruction: 'For each question, choose the correct answer.',
    rubricCode: 'demoRwPart2',
  },
  {
    type: 'split_cloze_mcq',
    skill: 'reading_writing',
    label: 'Reading Part 4 · Multiple-Choice Cloze',
    defaultTitle: 'Part 4 (Multiple-Choice Cloze)',
    defaultInstruction: 'For each question, choose the correct answer.',
    rubricCode: 'demoRwPart4',
  },
  {
    type: 'cloze_open',
    skill: 'reading_writing',
    label: 'Reading Part 5 · Open Cloze (1 word)',
    defaultTitle: 'Part 5 (Open Cloze)',
    defaultInstruction: 'For each question, write the correct answer. Write ONE word for each gap.',
    rubricCode: 'demoRwPart5',
  },
  {
    type: 'writing',
    skill: 'reading_writing',
    label: 'Writing Part 6 · Email / Note (>= 25 words)',
    defaultTitle: 'Part 6 (Short Message / Email)',
    defaultInstruction: 'Write 25 words or more.',
    rubricCode: 'demoRwPart6',
  },
  {
    type: 'writing_pictures',
    skill: 'reading_writing',
    label: 'Writing Part 7 · 3 Pictures Story (>= 35 words)',
    defaultTitle: 'Part 7 (Picture Story)',
    defaultInstruction:
      'Look at the three pictures. Write the story shown in the pictures. Write 35 words or more.',
    rubricCode: 'demoRwPart7',
  },
  {
    type: 'listening_mcq',
    skill: 'listening',
    label: 'Listening Part 1/3/4 · Trắc nghiệm Audio',
    defaultTitle: 'Listening Part 1 (Multiple Choice)',
    defaultInstruction: 'For each question, choose the correct answer.',
    rubricCode: 'demoLPart1',
  },
  {
    type: 'listening_form',
    skill: 'listening',
    label: 'Listening Part 2 · Điền thông tin Form',
    defaultTitle: 'Listening Part 2 (Gap Fill Form)',
    defaultInstruction:
      'For each question, write the correct answer in the gap. Write one word or a number or a date or a time.',
    rubricCode: 'demoLPart2',
  },
  {
    type: 'free_form',
    skill: 'reading_writing',
    label: 'Free-Form · Tự thiết kế bố cục & kéo thả khối',
    defaultTitle: 'Custom Part (Free-Form)',
    defaultInstruction: 'Read the materials and answer each question below.',
    rubricCode: 'freeFormCustom',
  },
];

export function createEmptyQuestionForPart(
  partType: PartType,
  number: number,
  seed = Date.now()
): ExamQuestion {
  const id = `q-${seed}-${number}-${Math.floor(Math.random() * 1000)}`;

  if (partType === 'mcq_card_split') {
    return {
      id,
      number,
      cardTitle: `Notice ${number}`,
      cardBody: 'Enter notice / message text here, or upload an image above.',
      prompt: '',
      options: [
        { key: 'A', text: 'Option 1' },
        { key: 'B', text: 'Option 2' },
        { key: 'C', text: 'Option 3' },
      ],
      correct: 'A',
    };
  }

  if (partType === 'split_mcq' || partType === 'split_cloze_mcq' || partType === 'listening_mcq') {
    return {
      id,
      number,
      prompt:
        partType === 'split_cloze_mcq'
          ? `Choose the correct word for gap ${number}.`
          : `Question ${number} prompt...`,
      options: [
        { key: 'A', text: 'Option 1' },
        { key: 'B', text: 'Option 2' },
        { key: 'C', text: 'Option 3' },
      ],
      correct: 'A',
    };
  }

  if (partType === 'cloze_open' || partType === 'listening_form') {
    return {
      id,
      number,
      prompt: partType === 'listening_form' ? `Field ${number}:` : `Gap ${number}`,
      correctList: ['answer'],
    };
  }

  if (partType === 'writing') {
    return {
      id,
      number,
      prompt:
        'You want to invite your English friend Alex to a weekend activity.\nWrite an email to Alex:\n• say what activity you want to do\n• say when and where to meet\n• say what Alex should bring.\nWrite 25 words or more.',
      minWords: 25,
      maxChars: 10000,
    };
  }

  // writing_pictures
  return {
    id,
    number,
    prompt:
      'Look at the three pictures. Write the story shown in the pictures. Write 35 words or more.',
    minWords: 35,
    maxChars: 10000,
  };
}

export function createEmptyPartTemplate(
  partType: PartType,
  partNumber: number,
  startQuestionNumber: number
): ExamPart {
  const meta = PART_TYPE_META.find((m) => m.type === partType) ?? PART_TYPE_META[0];
  const q1 = createEmptyQuestionForPart(partType, startQuestionNumber);

  const base: ExamPart = {
    partNumber,
    rubricCode: meta.rubricCode,
    title: meta.defaultTitle,
    instruction: meta.defaultInstruction,
    type: partType,
    questions: [q1],
  };

  if (partType === 'split_mcq') {
    base.passageTitle = 'Reading Passage Title';
    base.passageBlocks = [
      {
        heading: 'Section A',
        paragraphs: ['Write or paste the reading passage paragraph here.'],
      },
    ];
  } else if (partType === 'split_cloze_mcq') {
    base.passageTitle = 'Cloze Passage Title';
    base.passageTemplate = `Write your text here and mark blanks like {{gap:${startQuestionNumber}}} inside the paragraph.`;
  } else if (partType === 'cloze_open') {
    base.passageTitle = 'Open Cloze Email / Passage';
    base.passageTemplate = `Hi Sam,\nThank you {{gap:${startQuestionNumber}}} your message!`;
  } else if (partType === 'listening_mcq') {
    base.audioScript =
      'Question 1. Speaker A: What time does the train leave? Speaker B: At quarter past three.';
  } else if (partType === 'listening_form') {
    base.audioScript = 'Welcome to the City Sports Club. The opening day is Saturday...';
    base.formTitle = 'Listening Notes Form';
    base.formRows = [
      {
        label: q1.prompt || `Field ${startQuestionNumber}:`,
        qId: q1.id,
        number: q1.number,
      },
    ];
  }

  return base;
}

export function createBlankExam(skill: ExamSkill = 'reading_writing'): Exam {
  const firstType: PartType = skill === 'listening' ? 'listening_mcq' : 'mcq_card_split';
  return {
    id: `demo-manual-${Date.now()}`,
    title:
      skill === 'listening'
        ? 'Digital Exam Portal Demo – Listening (Custom)'
        : 'Digital Exam Portal Demo – Reading and Writing (Custom)',
    skill,
    durationMinutes: skill === 'listening' ? 35 : 60,
    source: 'manual',
    createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    parts: [createEmptyPartTemplate(firstType, 1, 1)],
  };
}

/**
 * Deep-clones an existing exam for safe editing. Built-in exams are cloned with a new ID
 * so the original sample tests remain intact unless explicitly overwritten.
 */
export function cloneExamForManualEdit(exam: Exam): Exam {
  const cloned = JSON.parse(JSON.stringify(exam)) as Exam;
  if (exam.source === 'builtin') {
    return {
      ...cloned,
      id: `demo-manual-${Date.now()}`,
      title: `${exam.title} (Bản chỉnh sửa)`,
      source: 'manual',
      createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    };
  }
  return cloned;
}
