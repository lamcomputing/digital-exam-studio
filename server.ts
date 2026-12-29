import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { DEFAULT_EXAMS } from './server/data/defaultExams.ts';
import {
  createLoginRateLimiter,
  evictFinishedOrExpiredAttempts,
  extractBearerToken,
  filterPublicExams,
  isSubmissionLate,
  sanitizeReportForCandidate,
  signAdminToken,
  verifyAdminPassword,
  verifyAdminToken,
} from './server/security.ts';
import {
  resolveSafeUploadFilePath,
  resolveUploadsDir,
  saveAudioBufferAtomic,
  validateAudioUpload,
} from './server/audio.ts';
import { StoreUnavailableError, createJsonFileStore } from './server/store.ts';
import {
  applyTeacherWritingGrades,
  canPublishExam,
  gradeExam,
  isWritingQuestion,
  normalizeExamAnswerSources,
  sanitizePaperInstruction,
  validateImportedExams,
} from './src/utils/examLogic.ts';
import { extractPageNumber, normalizeBox2D } from './src/utils/imageCrop.ts';
import { parseGeminiJson } from './src/utils/jsonRepair.ts';
import {
  callWithRetryAndFallback,
  formatUserFriendlyGeminiError,
  resolveGeminiModelChain,
} from './src/utils/geminiResilience.ts';
import type { Exam, ExamPart, ScoreReport } from './src/types/exam.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function resolveWritableDataDir(): string {
  const preferred = path.resolve(__dirname, '.data');
  try {
    if (!fs.existsSync(preferred)) {
      fs.mkdirSync(preferred, { recursive: true });
    }
    fs.accessSync(preferred, fs.constants.W_OK);
    return preferred;
  } catch {
    const fallback = path.join(os.tmpdir(), 'digital-exam-portal-data');
    if (!fs.existsSync(fallback)) {
      fs.mkdirSync(fallback, { recursive: true });
    }
    return fallback;
  }
}

const DATA_DIR = resolveWritableDataDir();
const STORE_FILE = path.join(DATA_DIR, 'portal-store.json');
const UPLOADS_DIR = resolveUploadsDir(__dirname);

interface ExamAttempt {
  id: string;
  examId: string;
  guestName: string;
  startedAtMs: number;
  durationMinutes: number;
  submittedAtMs?: number;
  reportId?: string;
}

interface StoreData {
  exams: Exam[];
  results: ScoreReport[];
  attempts: ExamAttempt[];
}

const portalStore = createJsonFileStore<StoreData>({
  filePath: STORE_FILE,
  createInitial: () => ({
    exams: DEFAULT_EXAMS.map((ex) => normalizeExamAnswerSources(ex)),
    results: [],
    attempts: [],
  }),
  parse: (raw) => {
    const parsed = raw as Partial<StoreData> | null;
    if (!parsed || !Array.isArray(parsed.exams)) {
      throw new Error('portal-store.json does not have the expected structure');
    }
    const rawExams = parsed.exams.length > 0 ? parsed.exams : DEFAULT_EXAMS;
    return {
      exams: rawExams.map((ex) => normalizeExamAnswerSources(ex)),
      results: Array.isArray(parsed.results) ? parsed.results : [],
      attempts: Array.isArray(parsed.attempts) ? parsed.attempts : [],
    };
  },
});
const readStore = portalStore.read;
const mutateStore = portalStore.mutate;

/** Express 4 does not catch rejected async handlers; forward them to the error handler. */
function asyncRoute(
  handler: (req: express.Request, res: express.Response) => Promise<void>
): express.RequestHandler {
  return (req, res, next) => {
    handler(req, res).catch(next);
  };
}

const SCAN_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: 'Clean digital exam title derived from the page.',
    },
    skill: {
      type: 'string',
      description: 'Either "reading_writing" or "listening".',
    },
    durationMinutes: {
      type: 'integer',
      description: 'Recommended exam duration in minutes (e.g., 60 for Reading & Writing, 35 for Listening).',
    },
    overallConfidence: {
      type: 'number',
      description: 'Overall OCR & structural extraction confidence from 0.0 to 1.0.',
    },
    removedPaperInstructions: {
      type: 'array',
      items: { type: 'string' },
      description: 'List of paper-based phrases detected and removed (e.g., "Write on your answer sheet").',
    },
    parts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          partNumber: { type: 'integer' },
          rubricCode: {
            type: 'string',
            description: 'Section rubric identifier e.g. demoRwPart1, demoRwPart4, demoRwPart6, demoLPart1.',
          },
          title: { type: 'string' },
          originalPaperInstruction: {
            type: 'string',
            description: 'The verbatim instruction printed on the paper sheet.',
          },
          instruction: {
            type: 'string',
            description: 'Converted digital instruction with all paper answer-sheet directions removed.',
          },
          type: {
            type: 'string',
            description:
              'One of: mcq_card_split, split_mcq, split_cloze_mcq, cloze_open, writing, writing_pictures, listening_mcq, listening_form.',
          },
          passageTitle: { type: 'string' },
          passageTemplate: {
            type: 'string',
            description: 'Passage text for cloze tasks using {{gap:N}} placeholders for numbered gaps.',
          },
          passageParagraphs: {
            type: 'array',
            items: { type: 'string' },
            description: 'Paragraphs of reading passage for split_mcq tasks.',
          },
          audioScript: { type: 'string' },
          formTitle: { type: 'string' },
          storyPictureBoxes: {
            type: 'array',
            description:
              'Optional list of tight bounding boxes (integers 0..1000, 1-indexed pageNumber) surrounding any shared illustrations, photos, diagrams, maps, charts, or story panels belonging to THIS part (any Part number: Part 2 reading photos, Listening diagrams, Writing pictures, etc.). Leave empty [] if this part is text-only.',
            items: {
              type: 'object',
              properties: {
                ymin: { type: 'integer' },
                xmin: { type: 'integer' },
                ymax: { type: 'integer' },
                xmax: { type: 'integer' },
                pageNumber: { type: 'integer' },
              },
              required: ['ymin', 'xmin', 'ymax', 'xmax'],
            },
          },
          confidence: { type: 'number' },
          questions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                number: { type: 'integer' },
                prompt: {
                  type: 'string',
                  description: 'Question prompt text (or empty string "" if none).',
                },
                cardTitle: {
                  type: 'string',
                  description: 'Notice/message/sign heading if the question has a boxed card (or "" if not applicable).',
                },
                cardBody: {
                  type: 'string',
                  description: 'Full notice/message text if the question has a boxed card (or "" if not applicable).',
                },
                visualBox: {
                  type: 'object',
                  description:
                    'Optional tight bounding box (integers 0..1000, 1-indexed pageNumber) around an individual question visual stimulus (notice, sign, message box, email card, illustration, photo, or diagram) in ANY Part. Omit if this question is text-only with no visual graphic.',
                  properties: {
                    ymin: { type: 'integer' },
                    xmin: { type: 'integer' },
                    ymax: { type: 'integer' },
                    xmax: { type: 'integer' },
                    pageNumber: { type: 'integer' },
                  },
                  required: ['ymin', 'xmin', 'ymax', 'xmax'],
                },
                options: {
                  type: 'array',
                  description:
                    'For ALL multiple-choice questions (Part 1, 2, 3, 4, Listening MCQ), MUST list ALL printed choices (A, B, C) with pure choice text (strip A./B./C. prefixes). Use [] ONLY for writing or open-cloze tasks.',
                  items: {
                    type: 'object',
                    properties: {
                      key: { type: 'string' },
                      text: { type: 'string' },
                    },
                    required: ['key', 'text'],
                  },
                },
                correct: {
                  type: 'string',
                  description:
                    'ONLY fill the correct option key ("A", "B", or "C") when the answer is EXPLICITLY PRINTED or marked on the exam page (e.g., printed answer key). Otherwise MUST be empty string "". DO NOT guess or infer answers.',
                },
                correctList: {
                  type: 'array',
                  items: { type: 'string' },
                  description:
                    'ONLY fill accepted short answers when EXPLICITLY PRINTED on the exam page. Otherwise leave empty []. DO NOT guess or infer answers.',
                },
                minWords: { type: 'integer' },
                confidence: { type: 'number' },
              },
              required: ['number', 'prompt', 'cardTitle', 'cardBody', 'options', 'correct', 'confidence'],
            },
          },
        },
        required: ['partNumber', 'title', 'instruction', 'type', 'questions'],
      },
    },
  },
  required: ['title', 'skill', 'durationMinutes', 'overallConfidence', 'parts'],
};

const SCAN_SYSTEM_PROMPT = `You are a Digital Assessment Digitization Engine specializing in English exam paper-to-digital conversion with precise visual stimulus cropping.

Analyze the uploaded exam page image or PDF carefully and extract all exam parts, questions, AND exact bounding boxes for visual stimuli into the structured JSON schema.

CRITICAL CONVERSION RULES:
1. Detect the exam task type accurately:
   - Reading Part 1 (short notices/messages/signs with 3 options) -> type: "mcq_card_split", rubricCode: "demoRwPart1"
   - Reading Part 2 or Part 3 (longer passage + multiple choice questions) -> type: "split_mcq", rubricCode: "demoRwPart2" or "demoRwPart3"
   - Reading Part 4 (multiple-choice cloze with numbered gaps) -> type: "split_cloze_mcq", rubricCode: "demoRwPart4" (replace blanks in passageTemplate with {{gap:19}}, {{gap:20}}, etc.)
   - Reading Part 5 (open cloze, write ONE word) -> type: "cloze_open", rubricCode: "demoRwPart5" (replace blanks in passageTemplate with {{gap:25}}, {{gap:26}}, etc.)
   - Writing Part 6 (short email/note, >= 25 words) -> type: "writing", rubricCode: "demoRwPart6", minWords: 25
   - Writing Part 7 (picture story, >= 35 words) -> type: "writing_pictures", rubricCode: "demoRwPart7", minWords: 35
   - Listening Part 1 / 3 / 4 -> type: "listening_mcq", rubricCode: "demoLPart1"
   - Listening Part 2 (gap-fill form) -> type: "listening_form", rubricCode: "demoLPart2"

2. AUTONOMOUS VISUAL DETECTION ACROSS ALL PARTS (0..1000 NORMALIZED { ymin, xmin, ymax, xmax }):
   - Images, illustrations, photos, diagrams, maps, or boxed notices can appear in ANY Part (Part 1, Part 2, Part 3, Listening, Writing, etc.) — NEVER assume visuals only exist in Part 1 or Part 7.
   - Inspect EVERY part and EVERY question on the uploaded pages and DECIDE whether a genuine visual stimulus is present:
     a) Question-level visual ("visualBox"): If a specific question has a printed notice, sign, phone/email card, illustration, photo, or visual option graphic (in ANY Part), output a tight "visualBox": { ymin, xmin, ymax, xmax, pageNumber } around ONLY that visual (include its box border, EXCLUDE printed A/B/C text choices and external question numbers).
     b) Part-level visuals ("storyPictureBoxes"): If a Part has shared images accompanying the passage/task (e.g. photos in Part 2/3 reading, a diagram/map in Listening or Cloze, or sequential picture panels in Writing), output tight bounding boxes in "storyPictureBoxes" ordered left-to-right / top-to-bottom.
     c) Text-only parts/questions: If a Part or question is pure text with NO actual photo, drawing, diagram, or boxed notice/sign, leave "storyPictureBoxes": [] and OMIT "visualBox" — do NOT crop plain text paragraphs!
   - Coordinates MUST be integers in [0, 1000] where ymin=0 is top edge, ymax=1000 is bottom edge, xmin=0 is left edge, xmax=1000 is right edge.

3. STRICT COMPLETENESS REQUIREMENT:
   - Extract EVERY SINGLE numbered question visible on the page without stopping early! If the page shows Questions 1, 2, and 3, you MUST return all 3 complete question objects.
   - For EVERY multiple-choice question (Part 1, 2, 3, 4, Listening MCQ), you MUST include ALL printed options (typically A, B, C) with complete exact choice text. ONLY populate "correct" or "correctList" if the answer key is EXPLICITLY PRINTED on the page; otherwise leave "correct" as "" and "correctList" as [] — DO NOT infer or guess answers during scanning.
   - For EVERY boxed notice/card question ("mcq_card_split"), populate "cardTitle", "cardBody", "visualBox" (if boxed/illustrated), and "options" (only set "correct" if printed on the page).
   - For Writing tasks, include the writing question object (e.g. Question 32) with "prompt" and "minWords".

4. AUTOMATIC PAPER-TO-DIGITAL INSTRUCTION SANITIZATION:
   - Record the original printed rubric in "originalPaperInstruction".
   - Remove ALL paper-only phrasing such as "Write your answers on your answer sheet", "Mark the correct letter A, B or C on your answer sheet", "Write the story on your answer sheet", "Transfer your answers to the separate answer sheet", "Use a pencil", etc.
   - Replace with clean digital exam instructions (e.g. "For each question, choose the correct answer.", "For each question, write the correct answer. Write ONE word for each gap.", "Write 25 words or more.", "Look at the three pictures. Write the story shown in the pictures. Write 35 words or more.").
   - List every removed paper phrase in "removedPaperInstructions".

5. DO NOT include "A.", "B.", "C." inside option.text! Put the internal key ("A", "B", "C") in option.key and ONLY the pure choice text in option.text.
6. Provide realistic confidence scores (0.0 to 1.0) for each question, each part, and overallConfidence based on legibility and certainty.
7. Output strictly valid, compact RFC-8259 JSON (double-quoted keys, escaped newlines inside strings, zero trailing commas).`;

const VALID_PART_TYPES = new Set([
  'mcq_card_split',
  'split_mcq',
  'split_cloze_mcq',
  'cloze_open',
  'writing',
  'writing_pictures',
  'listening_mcq',
  'listening_form',
]);

// Bounded in-memory LRU cache keyed by SHA-256 of uploaded document payload so re-scans of
// the same page/file return instantly without burning quota or hitting temporary 503 spikes.
const MAX_SCAN_CACHE_ENTRIES = 30;
interface CachedScanResult {
  exam: Exam;
  overallConfidence: number;
  removedPaperInstructions: string[];
  modelUsed: string;
}
const scanResultCache = new Map<string, CachedScanResult>();

function getScanCache(hash: string): CachedScanResult | undefined {
  const hit = scanResultCache.get(hash);
  if (!hit) return undefined;
  // Refresh LRU order
  scanResultCache.delete(hash);
  scanResultCache.set(hash, hit);
  return hit;
}

function setScanCache(hash: string, value: CachedScanResult): void {
  if (scanResultCache.has(hash)) {
    scanResultCache.delete(hash);
  } else if (scanResultCache.size >= MAX_SCAN_CACHE_ENTRIES) {
    const oldestKey = scanResultCache.keys().next().value;
    if (oldestKey) scanResultCache.delete(oldestKey);
  }
  scanResultCache.set(hash, value);
}

function buildScanMediaInputBlock(mimeType: string, base64Data: string) {
  if (mimeType === 'application/pdf') {
    return {
      type: 'document' as const,
      mime_type: 'application/pdf',
      data: base64Data,
    };
  }
  return {
    type: 'image' as const,
    mime_type: mimeType,
    data: base64Data,
  };
}

function buildInteractionGenerationConfig(modelName: string, maxOutputTokens?: number) {
  // gemini-4-* supports thinking_level: "low" (faster, less prone to 503/timeouts on Vision OCR)
  // and must NOT receive deprecated sampling parameters like temperature/top_p/top_k.
  const config: { thinking_level?: 'low' | 'medium' | 'high'; max_output_tokens?: number } = {};
  if (modelName.startsWith('gemini-4-')) {
    config.thinking_level = 'low';
  }
  if (typeof maxOutputTokens === 'number') {
    config.max_output_tokens = maxOutputTokens;
  }
  return config;
}

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const loginRateLimiter = createLoginRateLimiter();
const scanRateLimiter = createLoginRateLimiter({
  maxAttempts: 20,
  windowMs: 60 * 60 * 1000, // 20 scans / hour
});
const ttsRateLimiter = createLoginRateLimiter({
  maxAttempts: 40,
  windowMs: 15 * 60 * 1000, // 40 TTS generations / 15 min per IP
});
// A whole exam room usually shares one public IP, so candidate limits are sized per room.
const EXAM_ROOM_RATE_LIMIT = Math.max(1, Math.floor(Number(process.env.EXAM_ROOM_RATE_LIMIT)) || 300);
const examRoomLimit = { maxAttempts: EXAM_ROOM_RATE_LIMIT, windowMs: 15 * 60 * 1000 };
const attemptStartRateLimiter = createLoginRateLimiter(examRoomLimit);
const attemptSubmitRateLimiter = createLoginRateLimiter(examRoomLimit);
const attemptReportRateLimiter = createLoginRateLimiter(examRoomLimit);

const GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
let cachedTtsClientKey = '';
let cachedTtsClient: GoogleGenAI | null = null;

function getTtsClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (cachedTtsClient && cachedTtsClientKey === apiKey) {
    return cachedTtsClient;
  }
  // speechMetadata and speechConfig require v1beta on @google/genai >= 3.0.0
  cachedTtsClient = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedTtsClientKey = apiKey;
  return cachedTtsClient;
}

function getConfiguredAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD || '').trim();
}

function getSessionSecret(): string {
  const configured = (process.env.SESSION_SECRET || '').trim();
  return configured || EPHEMERAL_SESSION_SECRET;
}

function isRequestAdminAuthenticated(req: express.Request): boolean {
  if (!getConfiguredAdminPassword()) return false;
  const token = extractBearerToken(req.headers.authorization);
  if (!token) return false;
  return verifyAdminToken(token, getSessionSecret()).valid;
}

function requireAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (!getConfiguredAdminPassword()) {
    res.status(401).json({
      error: 'Cổng quản trị đang tắt do máy chủ chưa cấu hình secret ADMIN_PASSWORD.',
    });
    return;
  }
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: 'Vui lòng đăng nhập quản trị viên để tiếp tục.' });
    return;
  }
  const verification = verifyAdminToken(token, getSessionSecret());
  if (!verification.valid) {
    res.status(401).json({ error: 'Phiên đăng nhập quản trị không hợp lệ hoặc đã hết hạn.' });
    return;
  }
  next();
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '25mb' }));

  if (!getConfiguredAdminPassword()) {
    console.warn('[security] ADMIN_PASSWORD is not configured — Admin portal is disabled.');
  } else if (!(process.env.SESSION_SECRET || '').trim()) {
    console.warn(
      '[security] SESSION_SECRET is not configured — using ephemeral in-memory signing key (admin sessions will reset on restart).'
    );
  }

  // Health & deployment readiness endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      env: process.env.NODE_ENV || 'development',
      adminConfigured: Boolean(getConfiguredAdminPassword()),
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ),
    });
  });

  // Admin portal availability status (safe public check, never reveals secrets)
  app.get('/api/admin/status', (_req, res) => {
    res.json({
      enabled: Boolean(getConfiguredAdminPassword()),
    });
  });

  // Admin login: timing-safe password check + 5 attempts / 15 min IP rate limit + 8h HMAC Bearer token
  app.post('/api/admin/login', (req, res) => {
    const configuredPassword = getConfiguredAdminPassword();
    if (!configuredPassword) {
      res.status(503).json({
        error:
          'Cổng quản trị đang tắt vì máy chủ chưa cấu hình secret ADMIN_PASSWORD. Vui lòng thiết lập trong Settings > Secrets.',
      });
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const rateCheck = loginRateLimiter.check(clientIp);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      const waitMins = Math.max(1, Math.ceil(rateCheck.retryAfterSec / 60));
      res.status(429).json({
        error: `Bạn đã nhập sai mật khẩu quá nhiều lần. Vui lòng thử lại sau khoảng ${waitMins} phút.`,
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!verifyAdminPassword(password, configuredPassword)) {
      const failure = loginRateLimiter.recordFailure(clientIp);
      if (failure.locked) {
        res.setHeader('Retry-After', String(failure.retryAfterSec));
        const waitMins = Math.max(1, Math.ceil(failure.retryAfterSec / 60));
        res.status(429).json({
          error: `Đã nhập sai 5 lần liên tiếp. Cổng đăng nhập tạm khóa trong ${waitMins} phút.`,
        });
        return;
      }
      res.status(401).json({
        error: `Mật khẩu quản trị không đúng (còn ${failure.remaining} lần thử).`,
      });
      return;
    }

    loginRateLimiter.reset(clientIp);
    const { token, expiresAt } = signAdminToken(getSessionSecret());
    res.json({ token, expiresAt });
  });

  // Public Exams list: ONLY published exams, stripped of answer keys & metadata
  app.get('/api/exams', (_req, res) => {
    const store = readStore();
    res.json({ exams: filterPublicExams(store.exams) });
  });

  // Admin Exams list: full exam objects including answer keys & drafts
  app.get('/api/admin/exams', requireAdmin, (_req, res) => {
    const store = readStore();
    res.json({ exams: store.exams });
  });

  app.post('/api/exams', requireAdmin, asyncRoute(async (req, res) => {
    const validation = validateImportedExams(req.body);
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const rawItems = Array.isArray(req.body) ? req.body : [req.body];
    const allowedSources = new Set(['builtin', 'scanned', 'imported', 'manual']);
    const incoming: Exam[] = [];

    for (let idx = 0; idx < validation.exams.length; idx++) {
      const ex = validation.exams[idx];
      const rawItem = rawItems[idx];
      const rawSrc = rawItem?.source;
      const preservedSource =
        typeof rawSrc === 'string' && allowedSources.has(rawSrc)
          ? (rawSrc as Exam['source'])
          : ex.source;

      // Exams without an explicit "published" status ALWAYS default to "draft".
      const requestedStatus: 'draft' | 'published' =
        rawItem?.status === 'published' ? 'published' : 'draft';

      const normalizedExam = normalizeExamAnswerSources({
        ...ex,
        status: requestedStatus,
        showAnswersAfterSubmit: Boolean(rawItem?.showAnswersAfterSubmit),
        source: preservedSource,
        overallConfidence:
          typeof rawItem?.overallConfidence === 'number'
            ? rawItem.overallConfidence
            : ex.overallConfidence,
      });

      // Server-side publish guard: reject (400) publishing while any ai_suggested question remains unconfirmed.
      if (normalizedExam.status === 'published') {
        const publishCheck = canPublishExam(normalizedExam);
        if (!publishCheck.ok) {
          res.status(400).json({
            error: publishCheck.error,
            unconfirmedQuestions: publishCheck.unconfirmedNumbers,
          });
          return;
        }
      }

      incoming.push(normalizedExam);
    }

    const updatedExams = await mutateStore((store) => {
      const existingIds = new Set(incoming.map((e) => e.id));
      const remaining = store.exams.filter((e) => !existingIds.has(e.id));
      store.exams = [...incoming, ...remaining];
      return store.exams;
    });

    res.status(201).json({ exams: updatedExams, added: incoming });
  }));

  app.delete('/api/exams/:id', requireAdmin, asyncRoute(async (req, res) => {
    const { id } = req.params;
    const outcome = await mutateStore<
      { ok: true; exams: Exam[] } | { ok: false; status: number; error: string }
    >((store) => {
      const target = store.exams.find((e) => e.id === id);
      if (!target) {
        return { ok: false, status: 404, error: 'Không tìm thấy đề thi.' };
      }
      if (target.source === 'builtin') {
        return { ok: false, status: 400, error: 'Không thể xóa bộ đề mẫu tích hợp sẵn.' };
      }
      store.exams = store.exams.filter((e) => e.id !== id);
      return { ok: true, exams: store.exams };
    });

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }
    res.json({ exams: outcome.exams });
  }));

  // Admin Results list (protected; client-submitted POST /api/results has been removed)
  app.get('/api/results', requireAdmin, (_req, res) => {
    const store = readStore();
    res.json({ results: store.results });
  });

  // Admin Writing grading: saves teacher scores and feedback into an existing ScoreReport
  app.patch('/api/admin/results/:id/writing', requireAdmin, asyncRoute(async (req, res) => {
    const reportId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!reportId) {
      res.status(400).json({ error: 'Thiếu mã báo cáo kết quả.' });
      return;
    }

    const outcome = await mutateStore<
      | { ok: true; report: ScoreReport; results: ScoreReport[] }
      | { ok: false; status: number; error: string }
    >((store) => {
      const idx = store.results.findIndex((r) => r.id === reportId);
      if (idx === -1) {
        return { ok: false, status: 404, error: 'Không tìm thấy báo cáo kết quả thi.' };
      }
      const applied = applyTeacherWritingGrades(store.results[idx], req.body?.grades);
      if (!applied.ok) {
        return { ok: false, status: 400, error: applied.error };
      }
      store.results[idx] = applied.report;
      return { ok: true, report: applied.report, results: store.results };
    });

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.json({ report: outcome.report, results: outcome.results });
  }));

  // Public candidate report lookup by attemptId (always sanitized via sanitizeReportForCandidate)
  app.get('/api/attempts/:attemptId/report', (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const reportRate = attemptReportRateLimiter.check(clientIp);
    if (!reportRate.allowed) {
      res.setHeader('Retry-After', String(reportRate.retryAfterSec));
      res.status(429).json({
        error: 'Bạn tra cứu kết quả quá nhanh. Vui lòng thử lại sau ít phút.',
      });
      return;
    }
    attemptReportRateLimiter.recordFailure(clientIp);

    const attemptId = typeof req.params.attemptId === 'string' ? req.params.attemptId.trim() : '';
    if (!attemptId) {
      res.status(400).json({ error: 'Thiếu mã lượt làm bài (attemptId).' });
      return;
    }

    const store = readStore();
    const attempt = store.attempts.find((a) => a.id === attemptId);
    const report = attempt?.reportId
      ? store.results.find((r) => r.id === attempt.reportId)
      : store.results.find((r) => r.attemptId === attemptId);

    if (!report) {
      res.status(404).json({
        error:
          'Không tìm thấy báo cáo cho mã lượt làm bài này. Vui lòng kiểm tra lại mã (ví dụ: ATT-...) hoặc đảm bảo bạn đã nộp bài.',
      });
      return;
    }

    const exam = store.exams.find((e) => e.id === report.examId);
    res.json({
      report: sanitizeReportForCandidate(report, Boolean(exam?.showAnswersAfterSubmit)),
    });
  });

  // Server-Authoritative Exam Attempt Start & Grading
  app.post('/api/attempts/start', asyncRoute(async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const startRate = attemptStartRateLimiter.check(clientIp);
    if (!startRate.allowed) {
      res.setHeader('Retry-After', String(startRate.retryAfterSec));
      res.status(429).json({
        error: 'Quá nhiều yêu cầu bắt đầu làm bài từ địa chỉ mạng này. Vui lòng thử lại sau ít phút.',
      });
      return;
    }
    attemptStartRateLimiter.recordFailure(clientIp);

    const examId = typeof req.body?.examId === 'string' ? req.body.examId.trim() : '';
    const rawGuestName = typeof req.body?.guestName === 'string' ? req.body.guestName.trim() : '';
    if (!examId) {
      res.status(400).json({ error: 'Thiếu mã đề thi (examId).' });
      return;
    }

    const isAdmin = isRequestAdminAuthenticated(req);
    const outcome = await mutateStore<
      | { ok: true; attempt: ExamAttempt }
      | { ok: false; status: number; error: string }
    >((store) => {
      const exam = store.exams.find((e) => e.id === examId);
      if (!exam || (exam.status === 'draft' && !isAdmin)) {
        return { ok: false, status: 404, error: 'Không tìm thấy đề thi đã phát hành.' };
      }

      const startedAtMs = Date.now();
      const attempt: ExamAttempt = {
        id: `ATT-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
        examId: exam.id,
        guestName: rawGuestName.slice(0, 120) || 'Thí sinh',
        startedAtMs,
        durationMinutes: exam.durationMinutes,
      };
      store.attempts = evictFinishedOrExpiredAttempts(
        [attempt, ...store.attempts],
        5000,
        startedAtMs
      );
      return { ok: true, attempt };
    });

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.status(201).json({
      attemptId: outcome.attempt.id,
      examId: outcome.attempt.examId,
      startedAt: new Date(outcome.attempt.startedAtMs).toISOString(),
      durationMinutes: outcome.attempt.durationMinutes,
    });
  }));

  app.post('/api/attempts/submit', asyncRoute(async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const submitRate = attemptSubmitRateLimiter.check(clientIp);
    if (!submitRate.allowed) {
      res.setHeader('Retry-After', String(submitRate.retryAfterSec));
      res.status(429).json({
        error: 'Quá nhiều yêu cầu nộp bài từ địa chỉ mạng này. Vui lòng thử lại sau ít phút.',
      });
      return;
    }
    attemptSubmitRateLimiter.recordFailure(clientIp);

    const attemptId = typeof req.body?.attemptId === 'string' ? req.body.attemptId.trim() : '';
    const rawAnswers = req.body?.answers;

    if (!attemptId) {
      res.status(400).json({ error: 'Thiếu mã lượt làm bài (attemptId).' });
      return;
    }
    if (!rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
      res.status(400).json({ error: 'Dữ liệu câu trả lời không hợp lệ.' });
      return;
    }

    const cleanAnswers: Record<string, string> = {};
    for (const [key, val] of Object.entries(rawAnswers as Record<string, unknown>)) {
      if (typeof val === 'string') {
        cleanAnswers[key] = val.slice(0, 20000);
      }
    }

    const outcome = await mutateStore<
      | { ok: true; status: number; report: ScoreReport }
      | { ok: false; status: number; error: string }
    >((store) => {
      const attempt = store.attempts.find((a) => a.id === attemptId);
      if (!attempt) {
        return { ok: false, status: 404, error: 'Không tìm thấy lượt làm bài hợp lệ.' };
      }

      const exam = store.exams.find((e) => e.id === attempt.examId);
      if (!exam) {
        return { ok: false, status: 404, error: 'Đề thi của lượt làm bài này không còn tồn tại.' };
      }

      if (attempt.submittedAtMs && attempt.reportId) {
        const existingReport = store.results.find((r) => r.id === attempt.reportId);
        if (existingReport) {
          return {
            ok: true,
            status: 200,
            report: sanitizeReportForCandidate(existingReport, Boolean(exam.showAnswersAfterSubmit)),
          };
        }
      }

      const submittedAtMs = Date.now();
      const durationSpentSec = Math.max(1, Math.floor((submittedAtMs - attempt.startedAtMs) / 1000));
      const late = isSubmissionLate(attempt.startedAtMs, submittedAtMs, attempt.durationMinutes);

      const graded = gradeExam(exam, cleanAnswers, attempt.guestName, durationSpentSec);
      const fullReport: ScoreReport = {
        ...graded,
        attemptId: attempt.id,
        isLate: late,
        answersVisible: true,
      };

      attempt.submittedAtMs = submittedAtMs;
      attempt.reportId = fullReport.id;
      store.results = [fullReport, ...store.results.filter((r) => r.id !== fullReport.id)];

      return {
        ok: true,
        status: 201,
        report: sanitizeReportForCandidate(fullReport, Boolean(exam.showAnswersAfterSubmit)),
      };
    });

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.status(outcome.status).json({ report: outcome.report });
  }));

  // Serve uploaded & cached Listening audio files with Range support (essential for iOS/Android <audio>)
  app.get('/uploads/:filename', (req, res) => {
    const resolved = resolveSafeUploadFilePath(UPLOADS_DIR, req.params.filename);
    if (!resolved.ok) {
      res.status(400).json({ error: 'Tên file audio không hợp lệ.' });
      return;
    }
    if (!fs.existsSync(resolved.filePath)) {
      res.status(404).json({ error: 'Không tìm thấy file audio.' });
      return;
    }
    res.setHeader('Content-Type', resolved.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(resolved.filePath);
  });

  // Admin Audio Upload (.mp3, .m4a, .wav) saved atomically into server uploads/ directory
  app.post(
    '/api/admin/upload-audio',
    requireAdmin,
    express.raw({
      type: [
        'audio/mpeg',
        'audio/mp3',
        'audio/mp4',
        'audio/x-m4a',
        'audio/m4a',
        'audio/aac',
        'audio/wav',
        'audio/x-wav',
        'audio/wave',
        'application/octet-stream',
      ],
      limit: '22mb',
    }),
    (req, res) => {
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const rawHeaderName =
        typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : '';
      let originalName = rawHeaderName;
      try {
        originalName = decodeURIComponent(rawHeaderName);
      } catch {
        // Keep raw header value if malformed percent-encoding
      }
      const contentType =
        typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined;

      const validation = validateAudioUpload(buffer, originalName, contentType);
      if (!validation.ok) {
        res.status(validation.status).json({ error: validation.error });
        return;
      }

      try {
        const saved = saveAudioBufferAtomic(UPLOADS_DIR, buffer, validation.ext, 'audio');
        res.status(201).json({
          url: saved.url,
          fileName: saved.fileName,
          size: buffer.length,
          mimeType: validation.mimeType,
        });
      } catch (err: unknown) {
        console.error('[upload-audio] Failed to save audio file:', err);
        res.status(500).json({ error: 'Không thể lưu file audio lên máy chủ.' });
      }
    }
  );

  // Gemini TTS Fallback for Listening parts on mobile devices without Web Speech API
  app.post('/api/tts', asyncRoute(async (req, res) => {
    const isAdmin = isRequestAdminAuthenticated(req);
    const examId = typeof req.body?.examId === 'string' ? req.body.examId.trim() : '';
    const partNumber =
      typeof req.body?.partNumber === 'number' ? req.body.partNumber : Number(req.body?.partNumber);
    const blockId = typeof req.body?.blockId === 'string' ? req.body.blockId.trim() : '';
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';

    let scriptText = '';
    if (examId && Number.isFinite(partNumber)) {
      const store = readStore();
      const exam = store.exams.find((e) => e.id === examId);
      if (!exam || (exam.status === 'draft' && !isAdmin)) {
        res.status(404).json({
          error: 'Không tìm thấy phần thi Listening tương ứng.',
        });
        return;
      }
      const part = exam.parts.find((p) => p.partNumber === partNumber);
      if (!part) {
        res.status(404).json({
          error: 'Không tìm thấy Part Listening tương ứng.',
        });
        return;
      }
      if (blockId) {
        const blk = (part.blocks || []).find((b) => b.id === blockId && b.type === 'audio');
        scriptText = (blk?.audioScript || '').trim();
      } else {
        scriptText = (part.audioScript || '').trim();
      }
    } else if (isAdmin && rawText) {
      scriptText = rawText;
    } else {
      res.status(400).json({
        error: 'Thiếu thông tin phần nghe (examId, partNumber) để tạo âm thanh.',
      });
      return;
    }

    if (!scriptText) {
      res.status(400).json({
        error: 'Phần nghe này hiện chưa có dữ liệu âm thanh khả dụng.',
      });
      return;
    }

    const boundedScript = scriptText.slice(0, 4000);
    const cacheHash = crypto
      .createHash('sha256')
      .update(`v1:Kore:${boundedScript}`)
      .digest('hex')
      .slice(0, 20);
    const cachedFilename = `tts-${cacheHash}.wav`;
    const cachedFilePath = path.resolve(UPLOADS_DIR, cachedFilename);

    if (
      cachedFilePath.startsWith(path.resolve(UPLOADS_DIR) + path.sep) &&
      fs.existsSync(cachedFilePath)
    ) {
      res.json({
        url: `/uploads/${cachedFilename}`,
        mimeType: 'audio/wav',
        cached: true,
        modelUsed: GEMINI_TTS_MODEL,
      });
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const rateCheck = ttsRateLimiter.check(clientIp);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      res.status(429).json({
        error: 'Hệ thống đang giới hạn tốc độ tạo âm thanh. Vui lòng thử lại sau ít phút.',
      });
      return;
    }

    const ttsClient = getTtsClient();
    if (!ttsClient) {
      res.status(503).json({
        error: 'Máy chủ chưa có tệp âm thanh gốc và hiện chưa cấu hình dịch vụ tạo giọng đọc.',
      });
      return;
    }

    ttsRateLimiter.recordFailure(clientIp);

    try {
      const { result: ttsResponse } = await callWithRetryAndFallback({
        models: [GEMINI_TTS_MODEL],
        maxRetriesPerModel: 1,
        baseDelayMs: 900,
        invoke: (modelName) =>
          ttsClient.models.generateContent({
            model: modelName,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: boundedScript,
                    speechMetadata: {
                      style:
                        'Clear, natural British English listening exam narrator speaking at a steady pace for English learners',
                    },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Kore' },
                },
              },
            },
          }),
      });

      const base64Audio =
        ttsResponse.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({
          error: 'Không thể tạo tệp âm thanh cho phần nghe này. Vui lòng báo giám thị hoặc thử lại sau.',
        });
        return;
      }

      const wavBuffer = Buffer.from(base64Audio, 'base64');
      const saved = saveAudioBufferAtomic(UPLOADS_DIR, wavBuffer, '.wav', 'tts', cacheHash);
      res.json({
        url: saved.url,
        mimeType: 'audio/wav',
        cached: false,
        modelUsed: GEMINI_TTS_MODEL,
      });
    } catch (err: unknown) {
      const formatted = formatUserFriendlyGeminiError(err);
      console.warn('[tts] Gemini TTS failed:', err instanceof Error ? err.message : err);
      res.status(formatted.status).json({
        error: `${formatted.message} Không thể tạo tệp âm thanh cho phần nghe này.`,
      });
    }
  }));

  // Gemini Vision Scan Endpoint (Admin-only)
  app.post('/api/scan-exam', requireAdmin, async (req, res) => {
    const { base64Data, mimeType, fileName } = req.body as {
      base64Data?: string;
      mimeType?: string;
      fileName?: string;
    };

    if (!base64Data || !mimeType) {
      res.status(400).json({ error: 'Vui lòng tải lên tệp ảnh (PNG, JPG, WEBP) hoặc PDF hợp lệ.' });
      return;
    }

    const allowedMime = [
      'image/png',
      'image/jpeg',
      'image/jpg',
      'image/webp',
      'application/pdf',
    ];
    if (!allowedMime.includes(mimeType.toLowerCase())) {
      res.status(400).json({
        error: `Định dạng tệp "${mimeType}" chưa được hỗ trợ. Vui lòng dùng PNG, JPG, WEBP hoặc PDF.`,
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        error:
          'Chưa cấu hình GEMINI_API_KEY trên máy chủ. Vui lòng thiết lập API key trong bảng Settings > Secrets để sử dụng tính năng Scan Gemini Vision.',
      });
      return;
    }

    try {
      const cleanedBase64 = base64Data.includes(',')
        ? base64Data.split(',')[1]
        : base64Data;
      const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;

      // Return instantly from LRU cache if this exact document page was already digitized
      const contentHash = crypto
        .createHash('sha256')
        .update(`${normalizedMime}:${cleanedBase64}`)
        .digest('hex');
      const cached = getScanCache(contentHash);
      if (cached) {
        res.json({
          exam: {
            ...cached.exam,
            id: `demo-scanned-${Date.now()}`,
            createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
          },
          overallConfidence: cached.overallConfidence,
          removedPaperInstructions: cached.removedPaperInstructions,
          modelUsed: cached.modelUsed,
          cached: true,
        });
        return;
      }

      // Enforce 20 scans / hour quota guard before invoking Gemini Vision
      const scanLimit = scanRateLimiter.check('global-scan');
      if (!scanLimit.allowed) {
        res.setHeader('Retry-After', String(scanLimit.retryAfterSec));
        const waitMins = Math.max(1, Math.ceil(scanLimit.retryAfterSec / 60));
        res.status(429).json({
          error: `Đã đạt giới hạn 20 lượt quét đề/giờ để bảo vệ hạn mức API. Vui lòng thử lại sau khoảng ${waitMins} phút.`,
        });
        return;
      }
      scanRateLimiter.recordFailure('global-scan');

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const modelChain = resolveGeminiModelChain(process.env.GEMINI_SCAN_MODELS);

      const { result: response, modelUsed, fellBack } = await callWithRetryAndFallback({
        models: modelChain,
        maxRetriesPerModel: 2,
        baseDelayMs: 1200,
        onRetry: ({ model, attempt, delayMs, reason }) => {
          console.warn(
            `[scan-exam] Transient error on ${model} (retry #${attempt} in ${delayMs}ms): ${reason}`
          );
        },
        onModelFailover: ({ fromModel, toModel, reason }) => {
          console.warn(`[scan-exam] Failing over ${fromModel} -> ${toModel}: ${reason}`);
        },
        invoke: (candidateModel) =>
          ai.interactions.create({
            model: candidateModel,
            system_instruction: SCAN_SYSTEM_PROMPT,
            input: [
              buildScanMediaInputBlock(normalizedMime, cleanedBase64),
              {
                type: 'text',
                text: `Digitize this ENTIRE English exam page (filename: "${
                  fileName || 'exam-page'
                }") into a complete Digital Exam JSON structure. Extract EVERY numbered question and ALL multiple-choice options (A, B, C). ONLY fill correct/correctList if the answer key is explicitly printed on the page (otherwise leave them empty and do NOT infer answers). Strip all paper-only answer-sheet instructions. Inspect EVERY Part (Part 1, Part 2, Part 3, Listening, Writing, etc.) and decide whether real visual elements (photos, illustrations, diagrams, charts, boxed notices/signs, or picture panels) are present; output accurate { ymin, xmin, ymax, xmax, pageNumber } (0..1000) bounding boxes in visualBox or storyPictureBoxes ONLY where genuine visuals exist, and omit boxes for text-only parts/questions.`,
              },
            ],
            generation_config: buildInteractionGenerationConfig(candidateModel, 32768),
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: SCAN_RESPONSE_SCHEMA,
            },
            store: false,
          }),
      });

      const rawJson = (response.output_text ?? '').trim();
      if (!rawJson) {
        res.status(502).json({
          error: 'Gemini Vision không trả về dữ liệu cấu trúc. Vui lòng thử lại với ảnh rõ nét hơn.',
          retryable: true,
        });
        return;
      }

      type RawScanPayload = {
        title?: string;
        skill?: string;
        durationMinutes?: number;
        overallConfidence?: number;
        removedPaperInstructions?: string[];
        parts?: Array<{
          partNumber?: number;
          rubricCode?: string;
          title?: string;
          originalPaperInstruction?: string;
          instruction?: string;
          type?: string;
          passageTitle?: string;
          passageTemplate?: string;
          passageParagraphs?: string[];
          audioScript?: string;
          formTitle?: string;
          storyPictureBoxes?: unknown[];
          confidence?: number;
          questions?: Array<{
            number?: number;
            prompt?: string;
            cardTitle?: string;
            cardBody?: string;
            visualBox?: unknown;
            options?: Array<{ key: string; text: string }>;
            correct?: string;
            correctList?: string[];
            minWords?: number;
            confidence?: number;
          }>;
        }>;
      };

      let parsed: RawScanPayload;
      try {
        const result = parseGeminiJson<RawScanPayload>(rawJson);
        parsed = result.data;
        if (result.repaired) {
          console.warn(
            `[scan-exam] Auto-repaired Gemini JSON output for "${fileName || 'upload'}" (len=${rawJson.length}, status=${response.status ?? 'unknown'})`
          );
        }
      } catch (parseErr) {
        console.error(
          `[scan-exam] Unrecoverable JSON error (len=${rawJson.length}, status=${response.status ?? 'unknown'}):`,
          parseErr instanceof Error ? parseErr.message : parseErr
        );
        res.status(502).json({
          error:
            'Tài liệu quá dài hoặc JSON trả về bị lỗi cú pháp. Hãy thử quét lại hoặc tách đề PDF dài thành từng trang/Part riêng (PNG/JPG) để đạt độ chính xác và cắt ảnh tối ưu.',
        });
        return;
      }

      const removedAll = new Set<string>(
        Array.isArray(parsed.removedPaperInstructions) ? parsed.removedPaperInstructions : []
      );

      const normalizedParts: ExamPart[] = (parsed.parts || [])
        .filter((p) => p && typeof p === 'object')
        .map((p, idx) => {
        const partNumber = typeof p.partNumber === 'number' ? p.partNumber : idx + 1;
        const safeType = VALID_PART_TYPES.has(p.type || '')
          ? (p.type as ExamPart['type'])
          : 'split_mcq';

        const sanitized = sanitizePaperInstruction(
          p.instruction || p.originalPaperInstruction || ''
        );
        sanitized.removedPhrases.forEach((phrase) => removedAll.add(phrase));

        const storyEntries = Array.isArray(p.storyPictureBoxes)
          ? p.storyPictureBoxes
              .map((b) => ({
                box: normalizeBox2D(b),
                page: extractPageNumber(b) ?? 1,
              }))
              .filter(
                (entry): entry is { box: [number, number, number, number]; page: number } =>
                  Boolean(entry.box)
              )
          : [];
        const validStoryBoxes = storyEntries.map((e) => e.box);
        const validStoryPages = storyEntries.map((e) => e.page);

        const questions = (Array.isArray(p.questions) ? p.questions : [])
          .filter((q) => q && typeof q === 'object')
          .map((q, qIdx) => {
            const qNum = typeof q.number === 'number' ? q.number : qIdx + 1;
            const cleanOptions = Array.isArray(q.options)
              ? q.options
                  .filter((opt) => opt && typeof opt === 'object')
                  .map((opt, optIdx) => ({
                    key: (typeof opt.key === 'string' && opt.key.trim()
                      ? opt.key
                      : ['A', 'B', 'C'][optIdx] || String(optIdx + 1)
                    ).trim(),
                    text: (typeof opt.text === 'string' ? opt.text : '')
                      .replace(/^[A-C][\.\)\-:]\s*/i, '')
                      .trim(),
                  }))
                  .filter((opt) => opt.text.length > 0)
              : undefined;

            const vBox = normalizeBox2D(q.visualBox);
            const vPage = vBox ? (extractPageNumber(q.visualBox) ?? 1) : undefined;
            const printedCorrect = q.correct?.trim() || undefined;
            const printedCorrectList =
              Array.isArray(q.correctList) && q.correctList.length > 0
                ? q.correctList.map((s) => s.trim()).filter(Boolean)
                : undefined;
            const isWritingPart = safeType === 'writing' || safeType === 'writing_pictures';
            const hasPrintedAnswer = Boolean(
              printedCorrect || (printedCorrectList && printedCorrectList.length > 0)
            );

            return {
              id: `scan-p${partNumber}-q${qNum}-${Date.now()}`,
              number: qNum,
              prompt: q.prompt?.trim() || undefined,
              cardTitle: q.cardTitle?.trim() || undefined,
              cardBody: q.cardBody?.trim() || undefined,
              visualBox: vBox,
              visualPage: vPage,
              options: cleanOptions && cleanOptions.length > 0 ? cleanOptions : undefined,
              correct: printedCorrect,
              correctList:
                printedCorrectList && printedCorrectList.length > 0
                  ? printedCorrectList
                  : undefined,
              answerSource: !isWritingPart && hasPrintedAnswer ? ('printed' as const) : undefined,
              minWords:
                safeType === 'writing'
                  ? q.minWords || 25
                  : safeType === 'writing_pictures'
                    ? q.minWords || 35
                    : undefined,
              maxChars: safeType.includes('writing') ? 10000 : undefined,
              confidence:
                typeof q.confidence === 'number'
                  ? Math.max(0, Math.min(1, q.confidence))
                  : typeof p.confidence === 'number'
                    ? Math.max(0, Math.min(1, p.confidence))
                    : 0.9,
            };
          });

        return {
          partNumber,
          rubricCode: p.rubricCode || `demoPart${partNumber}`,
          title: p.title || `Part ${partNumber}`,
          originalPaperInstruction: p.originalPaperInstruction?.trim() || undefined,
          instruction: sanitized.cleaned,
          type: safeType,
          passageTitle: p.passageTitle?.trim() || undefined,
          passageTemplate: p.passageTemplate?.trim() || undefined,
          passageBlocks:
            Array.isArray(p.passageParagraphs) && p.passageParagraphs.length > 0
              ? [{ paragraphs: p.passageParagraphs }]
              : undefined,
          audioScript: p.audioScript?.trim() || undefined,
          formTitle: p.formTitle?.trim() || undefined,
          formRows:
            safeType === 'listening_form'
              ? questions.map((q) => ({
                  label: q.prompt || `Question ${q.number}:`,
                  qId: q.id,
                  number: q.number,
                }))
              : undefined,
          storyPictureBoxes: validStoryBoxes.length > 0 ? validStoryBoxes : undefined,
          storyPicturePages: validStoryPages.length > 0 ? validStoryPages : undefined,
          confidence:
            typeof p.confidence === 'number' ? Math.max(0, Math.min(1, p.confidence)) : 0.9,
          questions,
        };
      });

      // Pass 2 Autonomous Visual Inspection & Localization across ALL Parts:
      // Inspect any Part lacking Part-level boxes and any Question lacking visualBox (not limited
      // to Part 1 or Part 7). The model decides whether each part/question genuinely contains a
      // visual illustration, photo, diagram, or boxed notice — and omits text-only items.
      const partsToInspect: Array<{ partNumber: number; title: string; type: string }> = [];
      const questionsToInspect: Array<{ partNumber: number; number: number; hint: string }> = [];

      normalizedParts.forEach((part) => {
        const hasPartBoxes = Boolean(part.storyPictureBoxes && part.storyPictureBoxes.length > 0);
        if (!hasPartBoxes) {
          partsToInspect.push({
            partNumber: part.partNumber,
            title: part.title,
            type: part.type,
          });
        }
        part.questions.forEach((q) => {
          if (!q.visualBox && questionsToInspect.length < 24) {
            questionsToInspect.push({
              partNumber: part.partNumber,
              number: q.number,
              hint:
                q.cardTitle ||
                q.prompt?.slice(0, 60) ||
                q.cardBody?.slice(0, 60) ||
                `Part ${part.partNumber} Q${q.number}`,
            });
          }
        });
      });

      if (partsToInspect.length > 0 || questionsToInspect.length > 0) {
        try {
          const boxSchema = {
            type: 'object',
            properties: {
              questionBoxes: {
                type: 'array',
                description:
                  'ONLY include questions that genuinely have a printed visual (boxed notice/sign/message card, illustration, photo, diagram, or picture choices). Omit text-only questions.',
                items: {
                  type: 'object',
                  properties: {
                    questionNumber: { type: 'integer' },
                    ymin: { type: 'integer' },
                    xmin: { type: 'integer' },
                    ymax: { type: 'integer' },
                    xmax: { type: 'integer' },
                    pageNumber: { type: 'integer' },
                  },
                  required: ['questionNumber', 'ymin', 'xmin', 'ymax', 'xmax'],
                },
              },
              partBoxes: {
                type: 'array',
                description:
                  'ONLY include parts that genuinely have shared visual illustrations, photos, diagrams, maps, charts, or story panels accompanying the part. Omit text-only parts.',
                items: {
                  type: 'object',
                  properties: {
                    partNumber: { type: 'integer' },
                    boxes: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          ymin: { type: 'integer' },
                          xmin: { type: 'integer' },
                          ymax: { type: 'integer' },
                          xmax: { type: 'integer' },
                          pageNumber: { type: 'integer' },
                        },
                        required: ['ymin', 'xmin', 'ymax', 'xmax'],
                      },
                    },
                  },
                  required: ['partNumber', 'boxes'],
                },
              },
            },
            required: ['questionBoxes', 'partBoxes'],
          };

          const locPromptLines = [
            'Inspect this uploaded exam document and DECIDE which Parts and Questions actually have printed visual graphics (illustrations, photographs, diagrams, maps, charts, comic/story panels, or boxed notices/signs/text-message cards).',
            'Return tight bounding boxes (0..1000 integers: ymin, xmin, ymax, xmax, and 1-indexed pageNumber) ONLY where a real visual graphic exists.',
            'CRITICAL: Do NOT invent boxes for plain text paragraphs or printed A/B/C text answer choices. If a Part or Question is text-only, omit it completely.',
          ];
          if (partsToInspect.length > 0) {
            locPromptLines.push(
              'Parts to check for shared Part-level images/illustrations/photos/diagrams (put matches in partBoxes):',
              ...partsToInspect.map((p) => `- Part ${p.partNumber} (${p.type}): "${p.title}"`)
            );
          }
          if (questionsToInspect.length > 0) {
            locPromptLines.push(
              'Questions to check for individual Question-level visual cards/notices/pictures (put matches in questionBoxes, EXCLUDING A/B/C text options):',
              ...questionsToInspect.map(
                (m) => `- Part ${m.partNumber} Question ${m.number}: "${m.hint}"`
              )
            );
          }

          const locChain = [modelUsed, ...modelChain.filter((m) => m !== modelUsed)];
          const { result: locResponse } = await callWithRetryAndFallback({
            models: locChain,
            maxRetriesPerModel: 1,
            baseDelayMs: 900,
            invoke: (candidateModel) =>
              ai.interactions.create({
                model: candidateModel,
                input: [
                  buildScanMediaInputBlock(normalizedMime, cleanedBase64),
                  { type: 'text', text: locPromptLines.join('\n') },
                ],
                generation_config: buildInteractionGenerationConfig(candidateModel, 8192),
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: boxSchema,
                },
                store: false,
              }),
          });

          const locRaw = (locResponse.output_text ?? '').trim();
          if (locRaw) {
            const locParsed = parseGeminiJson<{
              questionBoxes?: Array<{
                questionNumber?: number;
                ymin?: number;
                xmin?: number;
                ymax?: number;
                xmax?: number;
                pageNumber?: number;
              }>;
              partBoxes?: Array<{
                partNumber?: number;
                boxes?: Array<{
                  ymin?: number;
                  xmin?: number;
                  ymax?: number;
                  xmax?: number;
                  pageNumber?: number;
                }>;
              }>;
            }>(locRaw).data;

            const qBoxMap = new Map<number, { box: [number, number, number, number]; page: number }>();
            for (const qb of locParsed.questionBoxes || []) {
              const box = normalizeBox2D(qb);
              if (box && typeof qb.questionNumber === 'number') {
                qBoxMap.set(qb.questionNumber, { box, page: extractPageNumber(qb) ?? 1 });
              }
            }

            const partBoxMap = new Map<
              number,
              Array<{ box: [number, number, number, number]; page: number }>
            >();
            for (const sp of locParsed.partBoxes || []) {
              if (typeof sp.partNumber !== 'number' || !Array.isArray(sp.boxes)) continue;
              const entries = sp.boxes
                .map((b) => ({ box: normalizeBox2D(b), page: extractPageNumber(b) ?? 1 }))
                .filter(
                  (e): e is { box: [number, number, number, number]; page: number } =>
                    Boolean(e.box)
                );
              if (entries.length > 0) {
                partBoxMap.set(sp.partNumber, entries);
              }
            }

            normalizedParts.forEach((part) => {
              part.questions.forEach((q) => {
                if (!q.visualBox) {
                  const found = qBoxMap.get(q.number);
                  if (found) {
                    q.visualBox = found.box;
                    q.visualPage = found.page;
                  }
                }
              });
              if (!part.storyPictureBoxes || part.storyPictureBoxes.length === 0) {
                const foundPartImgs = partBoxMap.get(part.partNumber);
                if (foundPartImgs && foundPartImgs.length > 0) {
                  part.storyPictureBoxes = foundPartImgs.map((e) => e.box);
                  part.storyPicturePages = foundPartImgs.map((e) => e.page);
                }
              }
            });
          }
        } catch (locErr) {
          console.warn(
            '[scan-exam] Pass 2 visual inspection skipped:',
            locErr instanceof Error ? locErr.message : locErr
          );
        }
      }

      // Pass 3: Separate text-only, high-thinking AI call to propose answers + 1-sentence explanation
      // for objective questions that did NOT have a printed answer key on the scanned page.
      const unansweredTargets: Array<{
        partIdx: number;
        qIdx: number;
        questionId: string;
        number: number;
        partType: ExamPart['type'];
        partTitle: string;
        instruction: string;
        passageContext: string;
        cardTitle?: string;
        cardBody?: string;
        prompt?: string;
        options?: Array<{ key: string; text: string }>;
      }> = [];

      normalizedParts.forEach((part, partIdx) => {
        const passagePieces: string[] = [];
        if (part.passageTitle) passagePieces.push(`Title: ${part.passageTitle}`);
        if (part.passageTemplate) passagePieces.push(part.passageTemplate);
        if (part.passageBlocks?.length) {
          part.passageBlocks.forEach((b) => {
            if (b.heading) passagePieces.push(b.heading);
            if (b.paragraphs?.length) passagePieces.push(b.paragraphs.join('\n'));
          });
        }
        if (part.audioScript) passagePieces.push(`Audio Script:\n${part.audioScript}`);
        const passageContext = passagePieces.join('\n').slice(0, 6000);

        part.questions.forEach((q, qIdx) => {
          if (isWritingQuestion(part, q)) return;
          const hasAnswer = Boolean(q.correct?.trim() || (q.correctList && q.correctList.length > 0));
          if (!hasAnswer) {
            // Mark as ai_suggested right away so even if Pass 3 fails, it cannot publish unreviewed.
            q.answerSource = 'ai_suggested';
            unansweredTargets.push({
              partIdx,
              qIdx,
              questionId: q.id,
              number: q.number,
              partType: part.type,
              partTitle: part.title,
              instruction: part.instruction,
              passageContext,
              cardTitle: q.cardTitle,
              cardBody: q.cardBody,
              prompt: q.prompt,
              options: q.options,
            });
          }
        });
      });

      if (unansweredTargets.length > 0) {
        try {
          const suggestionSchema = {
            type: 'object',
            properties: {
              suggestions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    questionId: { type: 'string' },
                    number: { type: 'integer' },
                    correct: {
                      type: 'string',
                      description:
                        'For MCQ questions, the proposed option key (e.g. "A", "B", or "C"). Leave "" for open-cloze/fill-in questions.',
                    },
                    correctList: {
                      type: 'array',
                      items: { type: 'string' },
                      description:
                        'For open-cloze or listening_form questions, list 1 to 3 accepted words/answers. Leave [] for MCQ questions.',
                    },
                    explanation: {
                      type: 'string',
                      description:
                        'One concise sentence in Vietnamese explaining why this answer is proposed.',
                    },
                  },
                  required: ['questionId', 'number', 'correct', 'correctList', 'explanation'],
                },
              },
            },
            required: ['suggestions'],
          };

          const textOnlyPayload = unansweredTargets.map((t) => ({
            questionId: t.questionId,
            number: t.number,
            partType: t.partType,
            partTitle: t.partTitle,
            instruction: t.instruction,
            passageContext: t.passageContext || undefined,
            cardTitle: t.cardTitle,
            cardBody: t.cardBody,
            prompt: t.prompt,
            options: t.options,
          }));

          const suggestionChain = [modelUsed, ...modelChain.filter((m) => m !== modelUsed)];
          const { result: suggestionInteraction } = await callWithRetryAndFallback({
            models: suggestionChain,
            maxRetriesPerModel: 1,
            baseDelayMs: 1000,
            invoke: (suggestionModel) =>
              ai.interactions.create({
                model: suggestionModel,
                system_instruction:
                  'You are a careful English assessment reviewer. Given extracted text-only exam questions that have no printed answer key, propose the most likely correct answer for each question and provide EXACTLY ONE concise sentence in Vietnamese explaining why. Return strictly valid JSON matching the schema.',
                input: `Propose answers and a 1-sentence Vietnamese explanation for these extracted exam questions:\n${JSON.stringify(
                  textOnlyPayload,
                  null,
                  2
                )}`,
                generation_config: {
                  thinking_level: 'high',
                },
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: suggestionSchema,
                },
                store: false,
              }),
          });

          const rawSuggestions = (suggestionInteraction.output_text || '').trim();
          if (rawSuggestions) {
            const parsedSuggestions = parseGeminiJson<{
              suggestions?: Array<{
                questionId?: string;
                number?: number;
                correct?: string;
                correctList?: string[];
                explanation?: string;
              }>;
            }>(rawSuggestions).data;

            const suggestionById = new Map<
              string,
              { correct?: string; correctList?: string[]; explanation?: string }
            >();
            for (const s of parsedSuggestions.suggestions || []) {
              if (s.questionId) {
                suggestionById.set(s.questionId, s);
              }
            }

            unansweredTargets.forEach((target) => {
              const found =
                suggestionById.get(target.questionId) ||
                (parsedSuggestions.suggestions || []).find((s) => s.number === target.number);
              const qRef = normalizedParts[target.partIdx]?.questions[target.qIdx];
              if (!qRef) return;
              qRef.answerSource = 'ai_suggested';
              if (found) {
                if (qRef.options && qRef.options.length > 0) {
                  const proposedKey = (found.correct || '').trim().toUpperCase();
                  if (qRef.options.some((opt) => opt.key.toUpperCase() === proposedKey)) {
                    qRef.correct = proposedKey;
                  }
                } else {
                  const list = Array.isArray(found.correctList)
                    ? found.correctList.map((item) => item.trim()).filter(Boolean)
                    : found.correct?.trim()
                      ? [found.correct.trim()]
                      : [];
                  if (list.length > 0) {
                    qRef.correctList = list;
                  }
                }
                if (found.explanation?.trim()) {
                  qRef.explanation = found.explanation.trim();
                }
              }
            });
          }
        } catch (suggestErr) {
          console.warn(
            '[scan-exam] Pass 3 text-only AI answer suggestion failed:',
            suggestErr instanceof Error ? suggestErr.message : suggestErr
          );
        }
      }

      const overallConfidence =
        typeof parsed.overallConfidence === 'number'
          ? Math.max(0, Math.min(1, parsed.overallConfidence))
          : 0.9;

      const skill = parsed.skill === 'listening' ? 'listening' : 'reading_writing';

      const draftExam: Exam = {
        id: `demo-scanned-${Date.now()}`,
        title:
          parsed.title?.trim() ||
          `Digital Exam Portal Demo – ${fileName?.replace(/\.[^/.]+$/, '') || 'Scanned Test'}`,
        skill,
        durationMinutes:
          typeof parsed.durationMinutes === 'number' && parsed.durationMinutes > 0
            ? parsed.durationMinutes
            : skill === 'listening'
              ? 35
              : 60,
        status: 'draft',
        source: 'scanned',
        overallConfidence,
        createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
        parts: normalizedParts,
      };

      const removedList = Array.from(removedAll);
      setScanCache(contentHash, {
        exam: draftExam,
        overallConfidence,
        removedPaperInstructions: removedList,
        modelUsed,
      });

      res.json({
        exam: draftExam,
        overallConfidence,
        removedPaperInstructions: removedList,
        modelUsed,
        fellBack,
        cached: false,
      });
    } catch (err: unknown) {
      const formatted = formatUserFriendlyGeminiError(err);
      res.status(formatted.status).json({
        error: formatted.message,
        retryable: formatted.retryable,
      });
    }
  });

  // Return JSON 404 for unknown API routes instead of SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint không tồn tại.' });
  });

  // JSON errors for the API (after all API routes)
  app.use(
    '/api',
    (err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      if (err instanceof StoreUnavailableError) {
        res.status(503).json({
          error:
            'Dữ liệu trên máy chủ đang gặp sự cố và đã được giữ nguyên để khôi phục. Vui lòng báo quản trị viên.',
        });
        return;
      }
      const status = (err as { status?: unknown } | null)?.status;
      if (typeof status === 'number' && status >= 400 && status < 500) {
        res.status(status).json({ error: 'Yêu cầu không hợp lệ hoặc quá lớn.' });
        return;
      }
      console.error('[api] Unhandled error:', err);
      res.status(500).json({ error: 'Máy chủ gặp lỗi. Vui lòng thử lại.' });
    }
  );

  // Mount Vite middleware in development or static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(express.static(distPath, { index: false }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Digital Exam Portal Demo server listening on http://0.0.0.0:${PORT}`);
  });
}

createApp();
