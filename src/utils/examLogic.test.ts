import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTeacherWritingGrades,
  canPublishExam,
  countWords,
  formatMinuteCountdown,
  calculateScoreScale,
  gradeExam,
  normalizeExamAnswerSources,
  resolveQuestionAnswerSource,
  sanitizePaperInstruction,
  resultsToCsv,
  validateImportedExams,
  getAllQuestions,
  getAdjacentExamStep,
} from './examLogic';
import { DEFAULT_EXAMS } from '../../server/data/defaultExams';
import {
  ADMIN_TOKEN_TTL_MS,
  createLoginRateLimiter,
  evictFinishedOrExpiredAttempts,
  extractBearerToken,
  filterPublicExams,
  isSubmissionLate,
  sanitizeExamForPublic,
  sanitizeReportForCandidate,
  signAdminToken,
  verifyAdminPassword,
  verifyAdminToken,
} from '../../server/security';
import { normalizeBox2D, box2DToPixelRect, extractPageNumber } from './imageCrop';
import { parseGeminiJson } from './jsonRepair';
import {
  createBlankExam,
  createEmptyPartTemplate,
  cloneExamForManualEdit,
} from './examTemplates';
import {
  isTransientGeminiError,
  callWithRetryAndFallback,
  formatUserFriendlyGeminiError,
  resolveGeminiModelChain,
} from './geminiResilience';
import {
  validateExamForAuthoring,
  renumberExamQuestions,
  duplicateQuestionInPart,
} from './examValidation';
import {
  createFreeFormPart,
  addBlockToFreeFormPart,
  removeBlockFromFreeFormPart,
  reorderExamPartsAndSync,
  reorderPartQuestionsAndSync,
  reorderFreeFormBlocksAndSync,
  adjustPartQuestionCount,
} from './freeFormBuilder';

test('countWords handles empty, multi-space, and multiline writing responses', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('   \n\t  '), 0);
  assert.equal(countWords('Hi Toni, would you like to go swimming on Saturday?'), 10);
  assert.equal(
    countWords('Line one   has four.\n\nLine two has\tthree.'),
    8
  );
});

test('formatMinuteCountdown shows minutes only above 60s and seconds in final minute', () => {
  assert.equal(formatMinuteCountdown(3600), '60 min left');
  assert.equal(formatMinuteCountdown(3541), '60 min left');
  assert.equal(formatMinuteCountdown(61), '2 min left');
  assert.equal(formatMinuteCountdown(60), '60 sec left');
  assert.equal(formatMinuteCountdown(15), '15 sec left');
  assert.equal(formatMinuteCountdown(0), '0 sec left');
  assert.equal(formatMinuteCountdown(-5), '0 sec left');
});

test('calculateScoreScale maps objective percentage to 100-150 score scale and performance band', () => {
  assert.deepEqual(calculateScoreScale(30, 30), {
    scale: 150,
    band: 'Band 4',
    grade: 'Grade A (Distinction)',
  });
  assert.deepEqual(calculateScoreScale(15, 30), {
    scale: 125,
    band: 'Band 2',
    grade: 'Grade C (Pass)',
  });
  assert.deepEqual(calculateScoreScale(0, 30), {
    scale: 100,
    band: 'Band 1',
    grade: 'Below Pass',
  });
});

test('gradeExam accurately scores Reading & Writing objective items and checks Writing word counts', () => {
  const rwExam = DEFAULT_EXAMS[0];
  const allQ = getAllQuestions(rwExam);
  assert.equal(allQ.length, 32);

  const answers: Record<string, string> = {
    rw1: 'B', // correct
    rw2: 'A', // wrong (correct C)
    rw25: 'A', // case-insensitive open cloze match ("a")
    rw26: 'in', // correct
    rw31:
      'Hi Toni, would you like to go swimming with me this Saturday morning at the city sports centre? We can take the bus together from the station at nine.', // 29 words >= 25
    rw32: 'Too short story.', // 3 words < 35
  };

  const report = gradeExam(rwExam, answers, 'Minh Anh');
  assert.equal(report.maxScore, 30);
  assert.equal(report.score, 3);
  assert.equal(report.guestName, 'Minh Anh');
  assert.equal(report.partBreakdown.length, 7);

  const p6 = report.partBreakdown.find((p) => p.partNumber === 6);
  const p7 = report.partBreakdown.find((p) => p.partNumber === 7);
  assert.equal(p6?.writingPassed, true);
  assert.equal(p7?.writingPassed, false);
});

test('sanitizePaperInstruction removes paper answer sheet directives', () => {
  const res = sanitizePaperInstruction(
    'Write 25 words or more. Write your email on your answer sheet.'
  );
  assert.equal(res.cleaned, 'Write 25 words or more.');
  assert.equal(res.removedPhrases.length, 1);

  const res2 = sanitizePaperInstruction(
    'For questions 1-6, mark the correct letter A, B or C on your answer sheet.'
  );
  assert.equal(res2.cleaned, 'For each question, choose the correct answer.');
  assert.ok(res2.removedPhrases.length >= 1);
});

test('resultsToCsv formats valid UTF-8 BOM RFC-4180 CSV with escaped commas/quotes', () => {
  const report = gradeExam(DEFAULT_EXAMS[1], { l1: 'C', l6: 'August' }, 'Tran, "Bao"');
  const csv = resultsToCsv([report]);
  assert.ok(csv.startsWith('\uFEFFReport ID,Candidate Name'));
  assert.ok(csv.includes('"Tran, ""Bao"""'));
  assert.ok(csv.includes('Digital Exam Portal Demo – Listening (Sample Test)'));
});

test('validateImportedExams validates schema and rejects malformed payloads', () => {
  const valid = validateImportedExams(DEFAULT_EXAMS[0]);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.exams.length, 1);
    assert.equal(valid.exams[0].source, 'imported');
  }

  const invalid = validateImportedExams({ title: 'Broken', skill: 'speaking', parts: [] });
  assert.equal(invalid.ok, false);
});

test('normalizeBox2D validates 0..1000 bounding boxes and rejects degenerate coordinates', () => {
  assert.deepEqual(normalizeBox2D([120, 80, 350, 500]), [120, 80, 350, 500]);
  assert.deepEqual(normalizeBox2D({ ymin: 179, xmin: 100, ymax: 309, xmax: 494 }), [179, 100, 309, 494]);
  assert.deepEqual(normalizeBox2D([-10, 5.4, 1025, 499.6]), [0, 5, 1000, 500]);
  assert.equal(normalizeBox2D([100, 100, 105, 500]), undefined); // height too small
  assert.equal(normalizeBox2D([500, 100, 200, 500]), undefined); // inverted y
  assert.equal(normalizeBox2D([100, 200]), undefined); // wrong length
  assert.equal(normalizeBox2D({ ymin: 100, xmin: 100 }), undefined); // missing keys
});

test('box2DToPixelRect maps normalized box to clamped image pixel rect with padding', () => {
  const rect = box2DToPixelRect([200, 100, 400, 500], 1000, 1500, 10);
  assert.deepEqual(rect, { sx: 90, sy: 290, sw: 420, sh: 320 });

  const edge = box2DToPixelRect([0, 0, 1000, 1000], 800, 600, 12);
  assert.deepEqual(edge, { sx: 0, sy: 0, sw: 800, sh: 600 });
});

test('extractPageNumber validates 1-indexed PDF page metadata', () => {
  assert.equal(extractPageNumber({ ymin: 10, xmin: 10, ymax: 100, xmax: 100, pageNumber: 2 }), 2);
  assert.equal(extractPageNumber({ pageNumber: 3.6 }), 4);
  assert.equal(extractPageNumber({ pageNumber: 0 }), undefined);
  assert.equal(extractPageNumber({ pageNumber: -2 }), undefined);
  assert.equal(extractPageNumber([10, 10, 100, 100]), undefined);
  assert.equal(extractPageNumber(null), undefined);
});

test('createBlankExam and createEmptyPartTemplate build valid editable exam templates', () => {
  const rw = createBlankExam('reading_writing');
  assert.equal(rw.skill, 'reading_writing');
  assert.equal(rw.source, 'manual');
  assert.equal(rw.durationMinutes, 60);
  assert.equal(rw.parts.length, 1);
  assert.equal(rw.parts[0].type, 'mcq_card_split');
  assert.equal(rw.parts[0].questions[0].options?.length, 3);

  const p5 = createEmptyPartTemplate('cloze_open', 5, 25);
  assert.ok(p5.passageTemplate?.includes('{{gap:25}}'));
  assert.equal(p5.questions[0].number, 25);

  const lForm = createEmptyPartTemplate('listening_form', 2, 6);
  assert.equal(lForm.formRows?.length, 1);
  assert.equal(lForm.formRows?.[0].qId, lForm.questions[0].id);
});

test('cloneExamForManualEdit clones built-in exams to new IDs while preserving custom exam IDs', () => {
  const clonedBuiltin = cloneExamForManualEdit(DEFAULT_EXAMS[0]);
  assert.notEqual(clonedBuiltin.id, DEFAULT_EXAMS[0].id);
  assert.equal(clonedBuiltin.source, 'manual');
  assert.ok(clonedBuiltin.title.includes('(Bản chỉnh sửa)'));
  // Ensure deep copy (mutating clone doesn't mutate built-in)
  clonedBuiltin.parts[0].title = 'Mutated';
  assert.notEqual(DEFAULT_EXAMS[0].parts[0].title, 'Mutated');

  const customExam = createBlankExam('listening');
  const clonedCustom = cloneExamForManualEdit(customExam);
  assert.equal(clonedCustom.id, customExam.id);
  assert.equal(clonedCustom.source, 'manual');
});

test('parseGeminiJson recovers trailing commas, fences, and unescaped newlines inside strings', () => {
  const messy = '```json\n{\n  "title": "Digital Exam\nReading",\n  "parts": [{"partNumber": 1,},],\n}\n```';
  const res = parseGeminiJson<{ title: string; parts: Array<{ partNumber: number }> }>(messy);
  assert.equal(res.repaired, true);
  assert.equal(res.data.title, 'Digital Exam\nReading');
  assert.equal(res.data.parts[0].partNumber, 1);
});

test('parseGeminiJson salvages completed questions when response is truncated mid-object', () => {
  const truncated = `{
    "title": "Digital Exam Portal Demo",
    "skill": "reading_writing",
    "parts": [
      {
        "partNumber": 1,
        "questions": [
          {"number": 1, "correct": "B", "confidence": 0.99},
          {"number": 2, "prompt": "What does the notice say?",`;
  const res = parseGeminiJson<{ title: string; parts: Array<{ questions: Array<{ number: number }> }> }>(
    truncated
  );
  assert.equal(res.repaired, true);
  assert.equal(res.data.title, 'Digital Exam Portal Demo');
  assert.equal(res.data.parts[0].questions.length, 2);
  assert.equal(res.data.parts[0].questions[0].number, 1);
});

test('getAdjacentExamStep steps question-by-question in Part 1 mcq_card_split and crosses Parts cleanly', () => {
  const rwExam = DEFAULT_EXAMS[0];
  // Start of Part 1 (Q1): prev is null, next is Q2 inside Part 1
  assert.equal(getAdjacentExamStep(rwExam, 0, 1, 'prev'), null);
  assert.deepEqual(getAdjacentExamStep(rwExam, 0, 1, 'next'), { partIdx: 0, questionNumber: 2 });

  // End of Part 1 (Q6): prev is Q5, next crosses into Part 2 (Q7)
  assert.deepEqual(getAdjacentExamStep(rwExam, 0, 6, 'prev'), { partIdx: 0, questionNumber: 5 });
  assert.deepEqual(getAdjacentExamStep(rwExam, 0, 6, 'next'), { partIdx: 1, questionNumber: 7 });

  // Stepping back from Part 2 lands on Q6 (final question of Part 1)
  assert.deepEqual(getAdjacentExamStep(rwExam, 1, 7, 'prev'), { partIdx: 0, questionNumber: 6 });

  // Multi-question Part 2 steps directly to Part 3
  assert.deepEqual(getAdjacentExamStep(rwExam, 1, 7, 'next'), { partIdx: 2, questionNumber: 14 });
});

test('isTransientGeminiError distinguishes temporary 503/429 outages from permanent 403/400 errors', () => {
  assert.equal(
    isTransientGeminiError(
      new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}')
    ),
    true
  );
  assert.equal(isTransientGeminiError(new Error('429 RESOURCE_EXHAUSTED')), true);
  assert.equal(isTransientGeminiError(new Error('fetch failed ECONNRESET')), true);
  assert.equal(isTransientGeminiError(new Error('403 API_KEY_INVALID')), false);
  assert.equal(isTransientGeminiError(new Error('400 INVALID_ARGUMENT')), false);
  assert.equal(isTransientGeminiError(new Error('404 NOT_FOUND')), false);
});

test('callWithRetryAndFallback retries 503 with backoff and automatically fails over to fallback model', async () => {
  const calls: string[] = [];
  const sleepDelays: number[] = [];

  const res = await callWithRetryAndFallback({
    models: resolveGeminiModelChain(),
    maxRetriesPerModel: 1,
    baseDelayMs: 100,
    sleep: async (ms) => {
      sleepDelays.push(ms);
    },
    invoke: async (model) => {
      calls.push(model);
      if (model === 'gemini-4-hydrogen') {
        throw new Error('{"error":{"code":503,"status":"UNAVAILABLE","message":"high demand"}}');
      }
      return { ok: true, via: model };
    },
  });

  assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(res.fellBack, true);
  assert.deepEqual(calls, ['gemini-4-hydrogen', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  assert.equal(sleepDelays.length, 1);
});

test('callWithRetryAndFallback aborts immediately on permanent 403 error without retrying', async () => {
  let count = 0;
  await assert.rejects(
    () =>
      callWithRetryAndFallback({
        models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
        maxRetriesPerModel: 2,
        sleep: async () => {},
        invoke: async () => {
          count += 1;
          throw new Error('403 API_KEY_INVALID');
        },
      }),
    /API_KEY_INVALID/
  );
  assert.equal(count, 1);
});

test('formatUserFriendlyGeminiError translates 503 UNAVAILABLE into actionable retryable Vietnamese error', () => {
  const err503 = formatUserFriendlyGeminiError(
    new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}')
  );
  assert.equal(err503.status, 503);
  assert.equal(err503.retryable, true);
  assert.ok(err503.message.includes('503'));
  assert.ok(err503.message.includes('Thử quét lại ngay'));
});

test('validateExamForAuthoring passes default exams with zero errors and flags missing keys or Cloze gaps', () => {
  const builtinIssues = validateExamForAuthoring(DEFAULT_EXAMS[0]);
  const builtinErrors = builtinIssues.filter((i) => i.severity === 'error');
  assert.equal(builtinErrors.length, 0);

  const draft = createBlankExam('reading_writing');
  draft.title = '';
  draft.parts[0].questions[0].correct = '';
  draft.parts[0].questions[0].options![1].text = '';
  const p5 = createEmptyPartTemplate('cloze_open', 2, 10);
  p5.passageTemplate = 'No gap placeholder here.';
  p5.questions[0].correctList = [];
  draft.parts.push(p5);

  const issues = validateExamForAuthoring(draft);
  assert.ok(issues.some((i) => i.id === 'exam-title' && i.severity === 'error'));
  assert.ok(issues.some((i) => i.id.includes('no-correct') && i.severity === 'error'));
  assert.ok(issues.some((i) => i.id.includes('empty-opt') && i.severity === 'warning'));
  assert.ok(issues.some((i) => i.id.includes('no-fill-key') && i.severity === 'error'));
  assert.ok(issues.some((i) => i.id.includes('missing-gap') && i.severity === 'warning'));
});

test('renumberExamQuestions renumbers sequentially and safely remaps Cloze {{gap:N}} markers', () => {
  const draft = createBlankExam('reading_writing');
  draft.parts[0].questions[0].number = 9;
  const clozePart = createEmptyPartTemplate('cloze_open', 4, 25);
  clozePart.questions.push({
    id: 'q-extra',
    number: 26,
    correctList: ['to'],
  });
  clozePart.passageTemplate = 'I went {{gap:25}} school {{gap:26}} study.';
  draft.parts.push(clozePart);

  const renumbered = renumberExamQuestions(draft);
  assert.equal(renumbered.parts[0].partNumber, 1);
  assert.equal(renumbered.parts[0].questions[0].number, 1);
  assert.equal(renumbered.parts[1].partNumber, 2);
  assert.equal(renumbered.parts[1].questions[0].number, 2);
  assert.equal(renumbered.parts[1].questions[1].number, 3);
  assert.equal(
    renumbered.parts[1].passageTemplate,
    'I went {{gap:2}} school {{gap:3}} study.'
  );
});

test('duplicateQuestionInPart deep-clones a question immediately after source with next number', () => {
  const part = createBlankExam('reading_writing').parts[0];
  part.questions[0].prompt = 'Original stem';
  const nextPart = duplicateQuestionInPart(part, 0, 2);
  assert.equal(nextPart.questions.length, 2);
  assert.equal(nextPart.questions[1].number, 2);
  assert.equal(nextPart.questions[1].prompt, 'Original stem');
  assert.notEqual(nextPart.questions[1].id, nextPart.questions[0].id);

  // Mutating clone options does not mutate original
  nextPart.questions[1].options![0].text = 'Changed';
  assert.notEqual(nextPart.questions[0].options![0].text, 'Changed');
});

test('gradeExam propagates Admin-authored question explanations to ScoreReport details', () => {
  const custom = cloneExamForManualEdit(DEFAULT_EXAMS[0]);
  custom.parts[0].questions[0].explanation = 'Notice states free parking after 6pm.';
  const report = gradeExam(custom, { [custom.parts[0].questions[0].id]: 'B' }, 'Tester');
  assert.equal(report.details[0].explanation, 'Notice states free parking after 6pm.');
});

test('createFreeFormPart, addBlockToFreeFormPart, and removeBlockFromFreeFormPart keep blocks and questions synced', () => {
  const ffPart = createFreeFormPart(1, 1, 'split');
  assert.equal(ffPart.type, 'free_form');
  assert.equal(ffPart.freeFormLayout, 'split');
  assert.equal(ffPart.questions.length, 1);
  assert.equal(ffPart.blocks?.length, 2);

  const addedImg = addBlockToFreeFormPart(ffPart, 'image');
  assert.equal(addedImg.part.blocks?.length, 3);
  assert.equal(addedImg.part.questions.length, 1);

  const addedTf = addBlockToFreeFormPart(addedImg.part, 'question', 'true_false');
  assert.equal(addedTf.part.questions.length, 2);
  assert.equal(addedTf.part.questions[1].questionKind, 'true_false');
  assert.ok(addedTf.createdQuestionId);

  const afterRemove = removeBlockFromFreeFormPart(addedTf.part, addedTf.createdBlockId);
  assert.equal(afterRemove.questions.length, 1);
  assert.equal(afterRemove.blocks?.length, 3);
});

test('adjustPartQuestionCount powers single - N + stepper across Template and Free-Form parts with auto-renumbering', () => {
  const exam = createBlankExam('reading_writing');
  const cloze = createEmptyPartTemplate('cloze_open', 2, 2);
  const ff = createFreeFormPart(3, 3, 'single');
  exam.parts.push(cloze, ff);

  // Increment Part 1 from 1 -> 2: Part 2 & Part 3 renumber to Q3 & Q4
  const step1 = adjustPartQuestionCount(exam, 0, 1);
  assert.equal(step1.parts[0].questions.length, 2);
  assert.equal(step1.parts[0].questions[1].number, 2);
  assert.equal(step1.parts[1].questions[0].number, 3);
  assert.equal(step1.parts[2].questions[0].number, 4);

  // Increment Cloze Part 2: auto-appends {{gap:N}} marker and renumbers
  const step2 = adjustPartQuestionCount(step1, 1, 1);
  assert.equal(step2.parts[1].questions.length, 2);
  assert.ok(step2.parts[1].passageTemplate?.includes('{{gap:4}}'));
  assert.equal(step2.parts[2].questions[0].number, 5);

  // Increment Free-Form Part 3: adds linked question block
  const step3 = adjustPartQuestionCount(step2, 2, 1);
  assert.equal(step3.parts[2].questions.length, 2);
  const qBlocks = step3.parts[2].blocks?.filter((b) => b.type === 'question') || [];
  assert.equal(qBlocks.length, 2);

  // Decrement Part 1 back to 1, and verify decrementing at 1 is a safe no-op
  const step4 = adjustPartQuestionCount(step3, 0, -1);
  assert.equal(step4.parts[0].questions.length, 1);
  const step5 = adjustPartQuestionCount(step4, 0, -1);
  assert.equal(step5.parts[0].questions.length, 1);
});

test('reorderExamPartsAndSync, reorderPartQuestionsAndSync, and reorderFreeFormBlocksAndSync reorder cleanly', () => {
  const exam = createBlankExam('reading_writing');
  const ff = createFreeFormPart(2, 2, 'single');
  const ffWith2 = addBlockToFreeFormPart(ff, 'question', 'short_answer').part;
  ffWith2.questions[0].prompt = 'First FF Q';
  ffWith2.questions[1].prompt = 'Second FF Q';
  exam.parts.push(ffWith2);

  // Drag Part 2 above Part 1
  const swappedParts = reorderExamPartsAndSync(exam, 1, 0);
  assert.equal(swappedParts.parts[0].type, 'free_form');
  assert.equal(swappedParts.parts[0].partNumber, 1);
  assert.equal(swappedParts.parts[0].questions[0].number, 1);
  assert.equal(swappedParts.parts[0].questions[1].number, 2);
  assert.equal(swappedParts.parts[1].questions[0].number, 3);

  // Drag Question 2 above Question 1 inside Part 1
  const swappedQs = reorderPartQuestionsAndSync(swappedParts, 0, 1, 0);
  assert.equal(swappedQs.parts[0].questions[0].prompt, 'Second FF Q');
  assert.equal(swappedQs.parts[0].questions[0].number, 1);
  assert.equal(swappedQs.parts[0].questions[1].prompt, 'First FF Q');
  assert.equal(swappedQs.parts[0].questions[1].number, 2);

  // Drag last Free-Form block before earlier block
  const blocks = swappedQs.parts[0].blocks!;
  const swappedBlks = reorderFreeFormBlocksAndSync(swappedQs, 0, blocks.length - 1, 1);
  assert.equal(swappedBlks.parts[0].questions[0].prompt, 'First FF Q');
});

test('gradeExam accurately scores mixed Free-Form MCQ, True/False, Short Answer, and Essay questions', () => {
  const exam = createBlankExam('reading_writing');
  let ff = createFreeFormPart(1, 1, 'split');
  ff = addBlockToFreeFormPart(ff, 'question', 'true_false').part;
  ff = addBlockToFreeFormPart(ff, 'question', 'short_answer').part;
  ff = addBlockToFreeFormPart(ff, 'question', 'essay').part;
  ff.questions[0].correct = 'B';
  ff.questions[1].correct = 'F';
  ff.questions[2].correctList = ['London', 'london city'];
  ff.questions[3].minWords = 10;
  exam.parts = [ff];

  const answers: Record<string, string> = {
    [ff.questions[0].id]: 'B',
    [ff.questions[1].id]: 'F',
    [ff.questions[2].id]: 'london',
    [ff.questions[3].id]: 'One two three four five six seven eight nine ten eleven words.',
  };

  const report = gradeExam(exam, answers, 'FreeForm Student');
  assert.equal(report.score, 3);
  assert.equal(report.maxScore, 3);
  assert.equal(report.scale, 150);
  assert.equal(report.details.length, 4);
  assert.equal(report.details[3].type, 'writing');
  assert.ok(report.details[3].writingStatus?.includes('Đạt yêu cầu'));
});

test('validateExamForAuthoring validates Free-Form questions by questionKind', () => {
  const exam = createBlankExam('reading_writing');
  let ff = createFreeFormPart(1, 1, 'single');
  ff = addBlockToFreeFormPart(ff, 'question', 'short_answer').part;
  ff.questions[0].correct = '';
  ff.questions[1].correctList = [];
  exam.parts = [ff];

  const issues = validateExamForAuthoring(exam);
  assert.ok(issues.some((i) => i.id.includes('no-correct') && i.severity === 'error'));
  assert.ok(issues.some((i) => i.id.includes('no-fill-key') && i.severity === 'error'));
});

test('sanitizeExamForPublic and filterPublicExams strip all answer keys, metadata, and draft exams', () => {
  const published = cloneExamForManualEdit(DEFAULT_EXAMS[0]);
  published.status = 'published';
  published.overallConfidence = 0.96;
  published.parts[0].confidence = 0.95;
  published.parts[0].originalPaperInstruction = 'Write on your answer sheet.';
  published.parts[0].questions[0].confidence = 0.98;
  published.parts[0].questions[0].explanation = 'Secret rationale pointing to option B.';

  const draft = cloneExamForManualEdit(DEFAULT_EXAMS[1]);
  draft.status = 'draft';

  const publicList = filterPublicExams([published, draft]);
  assert.equal(publicList.length, 1);

  const sanitized = publicList[0];
  assert.equal(sanitized.id, published.id);
  assert.equal('overallConfidence' in sanitized, false);
  assert.equal('confidence' in sanitized.parts[0], false);
  assert.equal('originalPaperInstruction' in sanitized.parts[0], false);

  for (const part of sanitized.parts) {
    assert.equal('confidence' in part, false);
    assert.equal('originalPaperInstruction' in part, false);
    for (const q of part.questions) {
      assert.equal('correct' in q, false);
      assert.equal('correctList' in q, false);
      assert.equal('confidence' in q, false);
      assert.equal('explanation' in q, false);
    }
  }

  // Raw serialized JSON must not contain any of the stripped keys
  const serialized = JSON.stringify(sanitizeExamForPublic(published));
  assert.equal(serialized.includes('"correct"'), false);
  assert.equal(serialized.includes('"correctList"'), false);
  assert.equal(serialized.includes('"confidence"'), false);
  assert.equal(serialized.includes('"originalPaperInstruction"'), false);
});

test('verifyAdminPassword performs timing-safe comparison across equal and differing lengths', () => {
  assert.equal(verifyAdminPassword('Sup3r-Secret!', 'Sup3r-Secret!'), true);
  assert.equal(verifyAdminPassword('Sup3r-Secret?', 'Sup3r-Secret!'), false);
  assert.equal(verifyAdminPassword('short', 'much-longer-admin-password'), false);
  assert.equal(verifyAdminPassword('', 'configured'), false);
  assert.equal(verifyAdminPassword('anything', ''), false);
});

test('signAdminToken and verifyAdminToken enforce HMAC signature and 8-hour expiration', () => {
  const secret = 'test-session-secret-key';
  const t0 = 1_700_000_000_000;
  const { token, expiresAt } = signAdminToken(secret, t0);

  assert.equal(expiresAt, t0 + ADMIN_TOKEN_TTL_MS);
  assert.equal(extractBearerToken(`Bearer ${token}`), token);
  assert.equal(extractBearerToken('Basic abc123'), null);

  // Valid before expiration
  const ok = verifyAdminToken(token, secret, t0 + 1000);
  assert.equal(ok.valid, true);

  // Tampered payload rejected
  const [payloadPart, sigPart] = token.split('.');
  const tamperedPayload = Buffer.from(
    JSON.stringify({ sub: 'admin', iat: t0, exp: t0 + 999999999, jti: 'evil' })
  ).toString('base64url');
  assert.equal(verifyAdminToken(`${tamperedPayload}.${sigPart}`, secret, t0 + 1000).valid, false);

  // Wrong signing secret rejected
  assert.equal(verifyAdminToken(`${payloadPart}.${sigPart}`, 'different-secret', t0 + 1000).valid, false);

  // Expired after 8 hours rejected
  const expired = verifyAdminToken(token, secret, t0 + ADMIN_TOKEN_TTL_MS + 1);
  assert.equal(expired.valid, false);
  if (!expired.valid) {
    assert.equal(expired.reason, 'expired');
  }
});

test('createLoginRateLimiter blocks after 5 failed attempts in 15 minutes and unlocks after window', () => {
  const limiter = createLoginRateLimiter({ maxAttempts: 5, windowMs: 15 * 60 * 1000 });
  const ip = '203.0.113.42';
  const t0 = 1_700_000_000_000;

  for (let i = 0; i < 4; i++) {
    assert.equal(limiter.check(ip, t0 + i * 1000).allowed, true);
    const res = limiter.recordFailure(ip, t0 + i * 1000);
    assert.equal(res.locked, false);
  }

  // 5th failed attempt locks the IP
  const fifth = limiter.recordFailure(ip, t0 + 5000);
  assert.equal(fifth.locked, true);
  assert.equal(limiter.check(ip, t0 + 60_000).allowed, false);

  // Other IPs remain unaffected
  assert.equal(limiter.check('198.51.100.7', t0 + 60_000).allowed, true);

  // Window expires after 15 minutes
  assert.equal(limiter.check(ip, t0 + 15 * 60 * 1000 + 6000).allowed, true);

  // Successful login resets counter immediately
  limiter.recordFailure(ip, t0 + 20 * 60 * 1000);
  limiter.reset(ip);
  assert.equal(limiter.check(ip, t0 + 20 * 60 * 1000 + 100).remaining, 5);
});

test('isSubmissionLate allows 2-minute grace period and flags submissions beyond duration + 2m', () => {
  const start = 1_700_000_000_000;
  // 60-minute exam: exactly 62m00s is still within grace
  assert.equal(isSubmissionLate(start, start + 62 * 60 * 1000, 60), false);
  // 62m01s is marked late
  assert.equal(isSubmissionLate(start, start + (62 * 60 + 1) * 1000, 60), true);
});

test('sanitizeReportForCandidate hides expected answers and explanations when showAnswersAfterSubmit is false', () => {
  const exam = cloneExamForManualEdit(DEFAULT_EXAMS[0]);
  exam.parts[0].questions[0].explanation = 'Hidden explanation';
  const fullReport = gradeExam(exam, { rw1: 'A', rw2: 'C' }, 'Candidate');

  const hidden = sanitizeReportForCandidate(fullReport, false);
  assert.equal(hidden.answersVisible, false);
  assert.equal(hidden.details[0].isCorrect, false);
  assert.equal(hidden.details[1].isCorrect, true);
  assert.equal('expected' in hidden.details[0], false);
  assert.equal('explanation' in hidden.details[0], false);

  const visible = sanitizeReportForCandidate(fullReport, true);
  assert.equal(visible.answersVisible, true);
  assert.ok(visible.details[0].expected);
  assert.equal(visible.details[0].explanation, 'Hidden explanation');
});

test('validateImportedExams defaults omitted status and scanned exams to draft', () => {
  const scannedWithoutStatus = {
    id: 'scanned-no-status',
    title: 'Scanned Test Without Status',
    skill: 'reading_writing',
    source: 'scanned',
    parts: [
      {
        partNumber: 1,
        rubricCode: 'demoRwPart1',
        title: 'Part 1',
        instruction: 'Choose the correct answer.',
        type: 'mcq_card_split',
        questions: [
          {
            id: 'sq1',
            number: 1,
            prompt: 'Q1',
            options: [
              { key: 'A', text: 'One' },
              { key: 'B', text: 'Two' },
            ],
            correct: 'A',
          },
        ],
      },
    ],
  };

  const importedWithoutStatus = {
    ...scannedWithoutStatus,
    id: 'imported-no-status',
    source: undefined,
  };

  const res = validateImportedExams([scannedWithoutStatus, importedWithoutStatus]);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.exams[0].status, 'draft');
    assert.equal(res.exams[0].source, 'scanned');
    // Legacy scanned question without answerSource defaults to ai_suggested
    assert.equal(res.exams[0].parts[0].questions[0].answerSource, 'ai_suggested');

    assert.equal(res.exams[1].status, 'draft');
    assert.equal(res.exams[1].source, 'imported');
    assert.equal(res.exams[1].parts[0].questions[0].answerSource, 'admin_confirmed');
  }
});

test('canPublishExam rejects publishing while any question has answerSource ai_suggested and allows once confirmed or printed', () => {
  const exam = cloneExamForManualEdit(DEFAULT_EXAMS[0]);
  exam.source = 'scanned';
  exam.parts.forEach((p) => {
    p.questions.forEach((q) => {
      q.answerSource = 'printed';
    });
  });
  exam.parts[0].questions[0].answerSource = 'ai_suggested';
  exam.parts[0].questions[1].answerSource = undefined; // scanned legacy -> ai_suggested

  const blocked = canPublishExam(exam);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.deepEqual(blocked.unconfirmedNumbers, [
      exam.parts[0].questions[0].number,
      exam.parts[0].questions[1].number,
    ]);
  }

  // Confirm both AI-suggested questions -> now publishable
  exam.parts[0].questions[0].answerSource = 'admin_confirmed';
  exam.parts[0].questions[1].answerSource = 'admin_confirmed';
  const allowed = canPublishExam(exam);
  assert.equal(allowed.ok, true);

  // Legacy builtin & manual exams resolve missing answerSource to admin_confirmed
  const normalizedBuiltin = normalizeExamAnswerSources(DEFAULT_EXAMS[0]);
  assert.equal(
    resolveQuestionAnswerSource(normalizedBuiltin.parts[0].questions[0], 'builtin'),
    'admin_confirmed'
  );
  assert.equal(canPublishExam(normalizedBuiltin).ok, true);

  // Public exam sanitization strips answerSource
  const pub = sanitizeExamForPublic(exam);
  assert.equal('answerSource' in pub.parts[0].questions[0], false);
});

test('sanitizeExamForPublic strips audioScript from parts and blocks and sets hasAudio flag accurately', () => {
  const listeningExam = cloneExamForManualEdit(DEFAULT_EXAMS[1]);
  // Add a free-form part with two audio blocks: one with script only, one without audio at all
  const ffPart = createFreeFormPart(listeningExam.parts.length + 1, 90, 'single');
  ffPart.blocks = [
    {
      id: 'blk-audio-script',
      type: 'audio',
      title: 'Hidden Script Block',
      audioScript: 'SECRET TRANSCRIPT LINE THAT MUST NOT LEAK',
    },
    {
      id: 'blk-audio-empty',
      type: 'audio',
      title: 'Empty Audio Block',
    },
  ];
  listeningExam.parts.push(ffPart);

  const sanitized = sanitizeExamForPublic(listeningExam);
  const serialized = JSON.stringify(sanitized);

  assert.equal(serialized.includes('"audioScript"'), false);
  assert.equal(serialized.includes('SECRET TRANSCRIPT LINE'), false);
  // Original listening Part 1 had audioScript -> hasAudio must be true
  assert.equal(sanitized.parts[0].hasAudio, true);
  assert.equal('audioScript' in sanitized.parts[0], false);

  const pubFfPart = sanitized.parts[sanitized.parts.length - 1];
  assert.equal(pubFfPart.hasAudio, false);
  assert.equal(pubFfPart.blocks?.[0].hasAudio, true);
  assert.equal('audioScript' in (pubFfPart.blocks?.[0] || {}), false);
  assert.equal(pubFfPart.blocks?.[1].hasAudio, false);
});

test('46. applyTeacherWritingGrades validates bounds, persists teacher feedback, and survives candidate sanitization', () => {
  const rwExam = DEFAULT_EXAMS[0];
  const writingDetails = getAllQuestions(rwExam).filter(
    (q) => q.partType === 'writing' || q.partType === 'writing_pictures'
  );
  assert.ok(writingDetails.length >= 2);

  const answers: Record<string, string> = {};
  writingDetails.forEach((w) => {
    answers[w.id] =
      'Hello Alex, thank you for your email. I would love to go cycling with you this Saturday morning near the park because the weather is sunny.';
  });

  const baseReport = gradeExam(rwExam, answers, 'Student Writing');
  baseReport.attemptId = 'ATT-TESTWRITING1';

  // Reject out-of-range score
  const invalidScore = applyTeacherWritingGrades(baseReport, [
    { questionId: writingDetails[0].id, score: 20, maxScore: 15, feedback: 'Too high' },
  ]);
  assert.equal(invalidScore.ok, false);

  // Reject non-writing questionId
  const nonWriting = applyTeacherWritingGrades(baseReport, [
    { questionId: baseReport.details[0].questionId, score: 10, maxScore: 15 },
  ]);
  assert.equal(nonWriting.ok, false);

  // Valid grading of all writing questions
  const applied = applyTeacherWritingGrades(
    baseReport,
    [
      {
        questionId: writingDetails[0].id,
        score: 13.5,
        maxScore: 15,
        feedback: 'Bố cục rõ ràng, trả lời đủ 3 ý chính.',
      },
      {
        questionId: writingDetails[1].id,
        score: 12,
        maxScore: 15,
        feedback: 'Mạch truyện tốt, lưu ý chia thì quá khứ nhất quán.',
      },
    ],
    '2026-06-01T10:00:00.000Z'
  );
  assert.equal(applied.ok, true);
  if (!applied.ok) return;

  const q1 = applied.report.details.find((d) => d.questionId === writingDetails[0].id);
  const q2 = applied.report.details.find((d) => d.questionId === writingDetails[1].id);
  assert.equal(q1?.teacherScore, 13.5);
  assert.equal(q1?.teacherMaxScore, 15);
  assert.equal(q1?.teacherFeedback, 'Bố cục rõ ràng, trả lời đủ 3 ý chính.');
  assert.equal(q2?.teacherScore, 12);

  const writingParts = applied.report.partBreakdown.filter((p) => p.isWriting);
  assert.ok(writingParts.length >= 2);
  assert.equal(writingParts[0].writingGraded, true);
  assert.equal(writingParts[0].writingScore, 13.5);
  assert.equal(writingParts[0].writingMaxScore, 15);
  assert.equal(writingParts[1].writingGraded, true);
  assert.equal(writingParts[1].writingScore, 12);

  // Sanitized candidate report hides objective expected answers when showAnswersAfterSubmit is false,
  // while keeping teacher Writing scores and feedback visible.
  const sanitized = sanitizeReportForCandidate(applied.report, false);
  const firstObjective = sanitized.details.find((d) => d.type === 'objective');
  assert.equal(firstObjective?.expected, undefined);
  const sanitizedWriting = sanitized.details.find((d) => d.questionId === writingDetails[0].id);
  assert.equal(sanitizedWriting?.teacherScore, 13.5);
  assert.equal(sanitizedWriting?.teacherFeedback, 'Bố cục rõ ràng, trả lời đủ 3 ý chính.');
});

test('47. evictFinishedOrExpiredAttempts trims only submitted or expired attempts and never drops active ones', () => {
  const now = 1_700_000_000_000;
  const minMs = 60_000;

  // Ordered newest-first
  const attempts = [
    { id: 'ATT-NEW-SUBMITTED', startedAtMs: now - 5 * minMs, durationMinutes: 60, submittedAtMs: now - 2 * minMs },
    { id: 'ATT-ACTIVE-1', startedAtMs: now - 10 * minMs, durationMinutes: 60 },
    { id: 'ATT-OLD-SUBMITTED', startedAtMs: now - 20 * minMs, durationMinutes: 60, submittedAtMs: now - 15 * minMs },
    { id: 'ATT-EXPIRED', startedAtMs: now - 90 * minMs, durationMinutes: 60 }, // past 60m + 2m grace
    { id: 'ATT-ACTIVE-2', startedAtMs: now - 30 * minMs, durationMinutes: 60 },
  ];

  // With maxCount = 3: 2 active must be preserved + 1 newest evictable (ATT-NEW-SUBMITTED)
  const trimmed = evictFinishedOrExpiredAttempts(attempts, 3, now);
  assert.deepEqual(
    trimmed.map((a) => a.id),
    ['ATT-NEW-SUBMITTED', 'ATT-ACTIVE-1', 'ATT-ACTIVE-2']
  );

  // Even when active count exceeds maxCount (maxCount = 1), ALL active attempts are preserved
  const overActive = evictFinishedOrExpiredAttempts(attempts, 1, now);
  assert.deepEqual(
    overActive.map((a) => a.id),
    ['ATT-ACTIVE-1', 'ATT-ACTIVE-2']
  );

  // When under maxCount, array is returned untouched
  const untouched = evictFinishedOrExpiredAttempts(attempts, 10, now);
  assert.equal(untouched.length, 5);
});

test('48. resolveGeminiModelChain strips quotes, models/ prefixes, API-key-like tokens, deprecated or malformed entries and falls back safely', () => {
  // Quoted comma-separated value (common when copying from .env.example into Secrets)
  assert.deepEqual(
    resolveGeminiModelChain('"gemini-4-hydrogen,gemini-3.5-flash-lite"'),
    ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']
  );

  // Leading models/ prefix, mixed quotes, duplicates, and whitespace
  assert.deepEqual(
    resolveGeminiModelChain(" 'models/gemini-4-hydrogen', models/gemini-4-hydrogen ; gemini-3.5-flash-lite "),
    ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']
  );

  // Deprecated, malformed, or accidentally pasted API-key tokens fall back to safe defaults
  assert.deepEqual(
    resolveGeminiModelChain('gemini-1.5-flash, gemini-2.0-flash, gemini-pro, invalid model name!'),
    ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']
  );
  assert.deepEqual(
    resolveGeminiModelChain('AQ.Ab8RN6TEST_ACCIDENTAL_KEY_VALUE'),
    ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']
  );

  // Friendly error formatting for unexpected model name format
  const formatted = formatUserFriendlyGeminiError(
    new Error('{"error":{"code":400,"message":"* GenerateContentRequest.model: unexpected model name format","status":"INVALID_ARGUMENT"}}')
  );
  assert.equal(formatted.status, 400);
  assert.equal(formatted.retryable, false);
  assert.ok(formatted.message.includes('GEMINI_SCAN_MODELS'));
});

test('49. callWithRetryAndFallback immediately fails over to fallback model when primary hits daily 429 quota', async () => {
  const calls: string[] = [];
  const res = await callWithRetryAndFallback({
    models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
    maxRetriesPerModel: 2,
    sleep: async () => {},
    invoke: async (model) => {
      calls.push(model);
      if (model === 'gemini-4-hydrogen') {
        const err = new Error('429 Rate limit exceeded for model gemini-4-hydrogen (limit: 20 requests per day on Free Tier). Please retry in 3h14m.');
        (err as Error & { status?: number }).status = 429;
        throw err;
      }
      return 'ok-from-fallback';
    },
  });

  assert.equal(res.result, 'ok-from-fallback');
  assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(res.fellBack, true);
  // Should NOT waste retries on the daily-exhausted primary model
  assert.deepEqual(calls, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
});
