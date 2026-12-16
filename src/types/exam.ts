export type ExamSkill = 'reading_writing' | 'listening';

export type PartType =
  | 'mcq_card_split'
  | 'split_mcq'
  | 'split_cloze_mcq'
  | 'cloze_open'
  | 'writing'
  | 'writing_pictures'
  | 'listening_mcq'
  | 'listening_form'
  | 'free_form';

export type FreeFormLayout = 'single' | 'split';
export type FreeFormBlockType = 'heading' | 'passage' | 'image' | 'audio' | 'question';
export type FreeFormQuestionKind = 'mcq' | 'true_false' | 'short_answer' | 'essay';

export interface FreeFormBlock {
  id: string;
  type: FreeFormBlockType;
  title?: string;
  content?: string;
  imageDataUrl?: string;
  caption?: string;
  audioUrl?: string;
  audioScript?: string;
  hasAudio?: boolean;
  qId?: string;
}

export interface QuestionOption {
  key: string; // Internal key ("A" | "B" | "C"), never displayed as prefix in Guest UI
  text: string;
}

/**
 * Normalized bounding box in Gemini Vision 0..1000 coordinate space:
 * [ymin, xmin, ymax, xmax]
 */
export type NormalizedBox2D = [number, number, number, number];

export type AnswerSource = 'printed' | 'ai_suggested' | 'admin_confirmed';

export interface ExamQuestion {
  id: string;
  number: number;
  questionKind?: FreeFormQuestionKind;
  prompt?: string;
  cardTitle?: string;
  cardBody?: string;
  visualBox?: NormalizedBox2D;
  visualPage?: number; // 1-indexed page number when scanned from multi-page PDF
  cardImageDataUrl?: string;
  options?: QuestionOption[];
  correct?: string;
  correctList?: string[];
  answerSource?: AnswerSource;
  minWords?: number;
  maxChars?: number;
  explanation?: string;
  confidence?: number;
}

export interface ListeningFormRow {
  label: string;
  staticText?: string;
  prefix?: string;
  suffix?: string;
  qId?: string;
  number?: number;
}

export interface PassageBlock {
  heading?: string;
  paragraphs: string[];
}

export interface ExamPart {
  partNumber: number;
  rubricCode: string;
  title: string;
  instruction: string;
  originalPaperInstruction?: string;
  type: PartType;
  freeFormLayout?: FreeFormLayout;
  blocks?: FreeFormBlock[];
  passageTitle?: string;
  passageBlocks?: PassageBlock[];
  passageTemplate?: string;
  passageHeaderMeta?: string;
  audioUrl?: string;
  audioScript?: string;
  hasAudio?: boolean;
  formTitle?: string;
  formRows?: ListeningFormRow[];
  storyPictureBoxes?: NormalizedBox2D[];
  storyPicturePages?: number[]; // 1-indexed page number per story picture box
  storyImages?: string[];
  confidence?: number;
  questions: ExamQuestion[];
}

export interface Exam {
  id: string;
  title: string;
  skill: ExamSkill;
  durationMinutes: number;
  audioUrl?: string;
  status?: 'draft' | 'published';
  showAnswersAfterSubmit?: boolean;
  source?: 'builtin' | 'scanned' | 'imported' | 'manual';
  overallConfidence?: number;
  createdAt?: string;
  parts: ExamPart[];
}

export interface FlattenedQuestion extends ExamQuestion {
  partIdx: number;
  partNumber: number;
  partType: PartType;
}

export interface WritingGradeInput {
  questionId: string;
  score: number;
  maxScore?: number;
  feedback?: string;
}

export interface QuestionResultDetail {
  questionId: string;
  number: number;
  partTitle: string;
  type: 'objective' | 'writing';
  userAns: string;
  expected?: string;
  isCorrect?: boolean;
  wordCount?: number;
  minWords?: number;
  writingStatus?: string;
  explanation?: string;
  teacherScore?: number;
  teacherMaxScore?: number;
  teacherFeedback?: string;
  gradedAt?: string;
}

export interface PartScoreBreakdown {
  partNumber: number;
  title: string;
  score: number;
  max: number;
  isWriting: boolean;
  writingPassed?: boolean;
  writingGraded?: boolean;
  writingScore?: number;
  writingMaxScore?: number;
}

export interface ScoreReport {
  id: string;
  attemptId?: string;
  guestName: string;
  examId: string;
  examTitle: string;
  skill: ExamSkill;
  score: number;
  maxScore: number;
  scale: number; // Normalized Score Scale 100 - 150
  cefr: string;
  durationSpentSec?: number;
  isLate?: boolean;
  answersVisible?: boolean;
  partBreakdown: PartScoreBreakdown[];
  details: QuestionResultDetail[];
  date: string;
}

export type ContrastTheme = 'default' | 'inverted' | 'yellow-on-black';
export type FontScale = 'sm' | 'base' | 'lg';
export type UserRole = 'guest' | 'admin';

export interface ScanResponsePayload {
  exam: Exam;
  overallConfidence: number;
  removedPaperInstructions: string[];
  modelUsed: string;
}
