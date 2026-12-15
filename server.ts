import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { DEFAULT_EXAMS } from './server/data/defaultExams.ts';
import {
  createLoginRateLimiter,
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
import { gradeExam, sanitizePaperInstruction, validateImportedExams } from './src/utils/examLogic.ts';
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
    const fallback = path.join(os.tmpdir(), 'ceq-inspera-portal-data');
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

function readStore(): StoreData {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(STORE_FILE)) {
      const initial: StoreData = {
        exams: DEFAULT_EXAMS,
        results: [],
        attempts: [],
      };
      fs.writeFileSync(STORE_FILE, JSON.stringify(initial, null, 2), 'utf-8');
      return initial;
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    const exams =
      Array.isArray(parsed.exams) && parsed.exams.length > 0 ? parsed.exams : DEFAULT_EXAMS;
    const results = Array.isArray(parsed.results) ? parsed.results : [];
    const attempts = Array.isArray(parsed.attempts) ? parsed.attempts : [];
    return { exams, results, attempts };
  } catch {
    return { exams: DEFAULT_EXAMS, results: [], attempts: [] };
  }
}

function writeStoreAtomic(store: StoreData): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${STORE_FILE}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), 'utf-8');
    fs.renameSync(tmpFile, STORE_FILE);
  } catch (err) {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup errors
    }
    throw err;
  }
}

let storeMutationQueue: Promise<unknown> = Promise.resolve();

function mutateStore<T>(mutator: (store: StoreData) => T): Promise<T> {
  const next = storeMutationQueue.then(() => {
    const store = readStore();
    const result = mutator(store);
    writeStoreAtomic(store);
    return result;
  });
  // Keep queue chain alive even if an individual mutation rejects
  storeMutationQueue = next.catch(() => {});
  return next;
}

const SCAN_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description: 'Clean Cambridge A2 Key Digital exam title derived from the page.',
    },
    skill: {
      type: Type.STRING,
      description: 'Either "reading_writing" or "listening".',
    },
    durationMinutes: {
      type: Type.INTEGER,
      description: 'Recommended exam duration in minutes (e.g., 60 for Reading & Writing, 35 for Listening).',
    },
    overallConfidence: {
      type: Type.NUMBER,
      description: 'Overall OCR & structural extraction confidence from 0.0 to 1.0.',
    },
    removedPaperInstructions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'List of paper-based phrases detected and removed (e.g., "Write on your answer sheet").',
    },
    parts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          partNumber: { type: Type.INTEGER },
          rubricCode: {
            type: Type.STRING,
            description: 'CEQ rubric identifier e.g. a2KeyRwPart1, a2KeyRwPart4, a2KeyRwPart6, a2KeyLPart1.',
          },
          title: { type: Type.STRING },
          originalPaperInstruction: {
            type: Type.STRING,
            description: 'The verbatim instruction printed on the paper sheet.',
          },
          instruction: {
            type: Type.STRING,
            description: 'Converted digital instruction with all paper answer-sheet directions removed.',
          },
          type: {
            type: Type.STRING,
            description:
              'One of: mcq_card_split, split_mcq, split_cloze_mcq, cloze_open, writing, writing_pictures, listening_mcq, listening_form.',
          },
          passageTitle: { type: Type.STRING },
          passageTemplate: {
            type: Type.STRING,
            description: 'Passage text for cloze tasks using {{gap:N}} placeholders for numbered gaps.',
          },
          passageParagraphs: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Paragraphs of reading passage for split_mcq tasks.',
          },
          audioScript: { type: Type.STRING },
          formTitle: { type: Type.STRING },
          storyPictureBoxes: {
            type: Type.ARRAY,
            description:
              'For Writing Part 7 (writing_pictures): list of 1 to 3 bounding boxes (integers 0..1000) tightly surrounding each story illustration panel ordered left-to-right, including 1-indexed pageNumber.',
            items: {
              type: Type.OBJECT,
              properties: {
                ymin: { type: Type.INTEGER },
                xmin: { type: Type.INTEGER },
                ymax: { type: Type.INTEGER },
                xmax: { type: Type.INTEGER },
                pageNumber: { type: Type.INTEGER },
              },
              required: ['ymin', 'xmin', 'ymax', 'xmax'],
            },
          },
          confidence: { type: Type.NUMBER },
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                number: { type: Type.INTEGER },
                prompt: {
                  type: Type.STRING,
                  description: 'Question prompt text (or empty string "" if none).',
                },
                cardTitle: {
                  type: Type.STRING,
                  description: 'Notice/message/sign heading for Part 1 (or "" if not applicable).',
                },
                cardBody: {
                  type: Type.STRING,
                  description: 'Full notice/message text for Part 1 (or "" if not applicable).',
                },
                visualBox: {
                  type: Type.OBJECT,
                  description:
                    'Tight bounding box (integers 0..1000 relative to the page) around the printed notice, sign, text message box, email card, or picture for this question (exclude A/B/C options and outside question number), with 1-indexed pageNumber.',
                  properties: {
                    ymin: { type: Type.INTEGER },
                    xmin: { type: Type.INTEGER },
                    ymax: { type: Type.INTEGER },
                    xmax: { type: Type.INTEGER },
                    pageNumber: { type: Type.INTEGER },
                  },
                  required: ['ymin', 'xmin', 'ymax', 'xmax'],
                },
                options: {
                  type: Type.ARRAY,
                  description:
                    'For ALL multiple-choice questions (Part 1, 2, 3, 4, Listening MCQ), MUST list ALL printed choices (A, B, C) with pure choice text (strip A./B./C. prefixes). Use [] ONLY for writing or open-cloze tasks.',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      key: { type: Type.STRING },
                      text: { type: Type.STRING },
                    },
                    required: ['key', 'text'],
                  },
                },
                correct: {
                  type: Type.STRING,
                  description:
                    'Correct option key ("A", "B", or "C") for MCQ tasks (infer accurately if not printed), or "" for writing/open-cloze tasks.',
                },
                correctList: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                minWords: { type: Type.INTEGER },
                confidence: { type: Type.NUMBER },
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

const SCAN_SYSTEM_PROMPT = `You are a Cambridge English Assessment Digitization Engine specializing in Cambridge A2 Key (KET) paper-to-digital (ceq.inspera.com) conversion with precise visual stimulus cropping.

Analyze the uploaded exam page image or PDF carefully and extract all exam parts, questions, AND exact bounding boxes for visual stimuli into the structured JSON schema.

CRITICAL CONVERSION RULES:
1. Detect the Cambridge A2 Key task type accurately:
   - Reading Part 1 (short notices/messages/signs with 3 options) -> type: "mcq_card_split", rubricCode: "a2KeyRwPart1"
   - Reading Part 2 or Part 3 (longer passage + multiple choice questions) -> type: "split_mcq", rubricCode: "a2KeyRwPart2" or "a2KeyRwPart3"
   - Reading Part 4 (multiple-choice cloze with numbered gaps) -> type: "split_cloze_mcq", rubricCode: "a2KeyRwPart4" (replace blanks in passageTemplate with {{gap:19}}, {{gap:20}}, etc.)
   - Reading Part 5 (open cloze, write ONE word) -> type: "cloze_open", rubricCode: "a2KeyRwPart5" (replace blanks in passageTemplate with {{gap:25}}, {{gap:26}}, etc.)
   - Writing Part 6 (short email/note, >= 25 words) -> type: "writing", rubricCode: "a2KeyRwPart6", minWords: 25
   - Writing Part 7 (picture story, >= 35 words) -> type: "writing_pictures", rubricCode: "a2KeyRwPart7", minWords: 35
   - Listening Part 1 / 3 / 4 -> type: "listening_mcq", rubricCode: "a2KeyLPart1"
   - Listening Part 2 (gap-fill form) -> type: "listening_form", rubricCode: "a2KeyLPart2"

2. VISUAL BOUNDING BOX DETECTION (0..1000 NORMALIZED { ymin, xmin, ymax, xmax }):
   - This app AUTOMATICALLY CROPS original visual boxes directly from the scanned paper image so candidates see the real notice/sign/illustration rather than re-typed text!
   - For Reading Part 1 ("mcq_card_split"): ALWAYS provide a tight, accurate "visualBox": { ymin, xmin, ymax, xmax } around EACH and EVERY question's printed notice, sign, email box, phone screen, or text message card (include its box border, EXCLUDE the A/B/C answer choices and question number outside the box).
   - For Writing Part 7 ("writing_pictures"): ALWAYS provide "storyPictureBoxes": an array of 3 tight { ymin, xmin, ymax, xmax } objects ordered left-to-right for each of the 3 story illustration panels (or 1 wide box covering all 3 pictures if they share a single border).
   - For any other illustrated question (e.g. Listening visual or notice in Writing Part 6), provide "visualBox" around the graphic/notice box.
   - Coordinates MUST be integers in [0, 1000] where ymin=0 is top edge, ymax=1000 is bottom edge, xmin=0 is left edge, xmax=1000 is right edge.

3. STRICT COMPLETENESS REQUIREMENT:
   - Extract EVERY SINGLE numbered question visible on the page without stopping early! If the page shows Questions 1, 2, and 3, you MUST return all 3 complete question objects.
   - For EVERY multiple-choice question (Part 1, 2, 3, 4, Listening MCQ), you MUST include ALL printed options (typically A, B, C) with complete exact choice text AND infer the correct key ("A", "B", or "C") in "correct".
   - For EVERY Part 1 question, populate "cardTitle", "cardBody", "visualBox", "options", and "correct".
   - For Writing Part 6/7, include the writing question object (e.g. Question 32) with "prompt" and "minWords".

4. AUTOMATIC PAPER-TO-DIGITAL INSTRUCTION SANITIZATION:
   - Record the original printed rubric in "originalPaperInstruction".
   - Remove ALL paper-only phrasing such as "Write your answers on your answer sheet", "Mark the correct letter A, B or C on your answer sheet", "Write the story on your answer sheet", "Transfer your answers to the separate answer sheet", "Use a pencil", etc.
   - Replace with clean Cambridge Digital Inspera instructions (e.g. "For each question, choose the correct answer.", "For each question, write the correct answer. Write ONE word for each gap.", "Write 25 words or more.", "Look at the three pictures. Write the story shown in the pictures. Write 35 words or more.").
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

function buildModelConfig(modelName: string, baseConfig: Record<string, unknown>) {
  // gemini-4-* supports ThinkingLevel.LOW (faster, far less prone to 503/timeouts on Vision OCR)
  // and must NOT receive deprecated sampling parameters like temperature/topP/topK.
  if (modelName.startsWith('gemini-4-')) {
    return {
      ...baseConfig,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    };
  }
  return baseConfig;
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

  app.post('/api/exams', requireAdmin, async (req, res) => {
    const validation = validateImportedExams(req.body);
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const rawItems = Array.isArray(req.body) ? req.body : [req.body];
    const allowedSources = new Set(['builtin', 'scanned', 'imported', 'manual']);
    const incoming = validation.exams.map((ex, idx) => {
      const rawSrc = rawItems[idx]?.source;
      const preservedSource =
        typeof rawSrc === 'string' && allowedSources.has(rawSrc)
          ? (rawSrc as Exam['source'])
          : ex.source;
      return {
        ...ex,
        status: rawItems[idx]?.status === 'draft' ? ('draft' as const) : ('published' as const),
        showAnswersAfterSubmit: Boolean(rawItems[idx]?.showAnswersAfterSubmit),
        source: preservedSource,
        overallConfidence:
          typeof rawItems[idx]?.overallConfidence === 'number'
            ? rawItems[idx].overallConfidence
            : ex.overallConfidence,
      };
    });

    const updatedExams = await mutateStore((store) => {
      const existingIds = new Set(incoming.map((e) => e.id));
      const remaining = store.exams.filter((e) => !existingIds.has(e.id));
      store.exams = [...incoming, ...remaining];
      return store.exams;
    });

    res.status(201).json({ exams: updatedExams, added: incoming });
  });

  app.delete('/api/exams/:id', requireAdmin, async (req, res) => {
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
  });

  // Admin Results list (protected; client-submitted POST /api/results has been removed)
  app.get('/api/results', requireAdmin, (_req, res) => {
    const store = readStore();
    res.json({ results: store.results });
  });

  // Server-Authoritative Exam Attempt Start & Grading
  app.post('/api/attempts/start', async (req, res) => {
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
      store.attempts = [attempt, ...store.attempts.slice(0, 4999)];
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
  });

  app.post('/api/attempts/submit', async (req, res) => {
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
  });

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
  app.post('/api/tts', async (req, res) => {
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
          fallbackToScript: true,
        });
        return;
      }
      const part = exam.parts.find((p) => p.partNumber === partNumber);
      if (!part) {
        res.status(404).json({
          error: 'Không tìm thấy Part Listening tương ứng.',
          fallbackToScript: true,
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
        error: 'Thiếu thông tin phần nghe (examId, partNumber) để tạo giọng đọc AI.',
        fallbackToScript: true,
      });
      return;
    }

    if (!scriptText) {
      res.status(400).json({
        error: 'Part này chưa có kịch bản lời thoại (Audio Script) để chuyển thành giọng nói.',
        fallbackToScript: true,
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
        error: 'Hệ thống đang giới hạn tốc độ tạo giọng đọc AI. Bạn có thể mở Audio Script để làm bài.',
        fallbackToScript: true,
      });
      return;
    }

    const ttsClient = getTtsClient();
    if (!ttsClient) {
      res.status(503).json({
        error:
          'Máy chủ chưa cấu hình GEMINI_API_KEY cho giọng đọc AI. Vui lòng mở Audio Script để tiếp tục làm bài.',
        fallbackToScript: true,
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
                        'Clear, natural British English listening exam narrator speaking at a steady pace for A2 learners',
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
          error: 'Gemini TTS không trả về dữ liệu âm thanh. Vui lòng mở Audio Script để tiếp tục.',
          fallbackToScript: true,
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
        error: `${formatted.message} Bạn có thể mở Audio Script để tiếp tục làm bài.`,
        fallbackToScript: true,
      });
    }
  });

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
            id: `ceq-scanned-${Date.now()}`,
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
          ai.models.generateContent({
            model: candidateModel,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: normalizedMime,
                    data: cleanedBase64,
                  },
                },
                {
                  text: `Digitize this ENTIRE Cambridge A2 Key exam page (filename: "${
                    fileName || 'exam-page'
                  }") into a complete CEQ Digital JSON structure. Extract EVERY numbered question, ALL multiple-choice options (A, B, C) and their correct answers, strip all paper-only answer-sheet instructions, and output accurate { ymin, xmin, ymax, xmax } (0..1000) bounding boxes in visualBox / storyPictureBoxes for EVERY notice, sign, message card, or story illustration panel.`,
                },
              ],
            },
            config: buildModelConfig(candidateModel, {
              systemInstruction: SCAN_SYSTEM_PROMPT,
              responseMimeType: 'application/json',
              responseSchema: SCAN_RESPONSE_SCHEMA,
              maxOutputTokens: 32768,
            }),
          }),
      });

      const rawJson = (response.text ?? '').trim();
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
            `[scan-exam] Auto-repaired Gemini JSON output for "${fileName || 'upload'}" (len=${rawJson.length}, finishReason=${response.candidates?.[0]?.finishReason ?? 'unknown'})`
          );
        }
      } catch (parseErr) {
        console.error(
          `[scan-exam] Unrecoverable JSON error (len=${rawJson.length}, finishReason=${response.candidates?.[0]?.finishReason ?? 'unknown'}):`,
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

            return {
              id: `scan-p${partNumber}-q${qNum}-${Date.now()}`,
              number: qNum,
              prompt: q.prompt?.trim() || undefined,
              cardTitle: q.cardTitle?.trim() || undefined,
              cardBody: q.cardBody?.trim() || undefined,
              visualBox: vBox,
              visualPage: vPage,
              options: cleanOptions && cleanOptions.length > 0 ? cleanOptions : undefined,
              correct: q.correct?.trim() || undefined,
              correctList:
                Array.isArray(q.correctList) && q.correctList.length > 0
                  ? q.correctList.map((s) => s.trim()).filter(Boolean)
                  : undefined,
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
          rubricCode: p.rubricCode || `a2KeyPart${partNumber}`,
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

      // Pass 2 Automatic Visual Localization Fallback:
      // If any Part 1 (mcq_card_split) question is missing visualBox OR any Part 7 (writing_pictures)
      // part is missing storyPictureBoxes, run a fast focused localization call solely for boxes.
      const missingNoticeQuestions: Array<{ partNumber: number; number: number; hint: string }> = [];
      const missingStoryParts: number[] = [];

      normalizedParts.forEach((part) => {
        if (part.type === 'mcq_card_split') {
          part.questions.forEach((q) => {
            if (!q.visualBox) {
              missingNoticeQuestions.push({
                partNumber: part.partNumber,
                number: q.number,
                hint: q.cardTitle || q.cardBody?.slice(0, 60) || `Question ${q.number} notice`,
              });
            }
          });
        }
        if (part.type === 'writing_pictures' && (!part.storyPictureBoxes || part.storyPictureBoxes.length === 0)) {
          missingStoryParts.push(part.partNumber);
        }
      });

      if (missingNoticeQuestions.length > 0 || missingStoryParts.length > 0) {
        try {
          const boxSchema = {
            type: Type.OBJECT,
            properties: {
              questionBoxes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    questionNumber: { type: Type.INTEGER },
                    ymin: { type: Type.INTEGER },
                    xmin: { type: Type.INTEGER },
                    ymax: { type: Type.INTEGER },
                    xmax: { type: Type.INTEGER },
                    pageNumber: { type: Type.INTEGER },
                  },
                  required: ['questionNumber', 'ymin', 'xmin', 'ymax', 'xmax'],
                },
              },
              storyParts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    partNumber: { type: Type.INTEGER },
                    boxes: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          ymin: { type: Type.INTEGER },
                          xmin: { type: Type.INTEGER },
                          ymax: { type: Type.INTEGER },
                          xmax: { type: Type.INTEGER },
                          pageNumber: { type: Type.INTEGER },
                        },
                        required: ['ymin', 'xmin', 'ymax', 'xmax'],
                      },
                    },
                  },
                  required: ['partNumber', 'boxes'],
                },
              },
            },
            required: ['questionBoxes', 'storyParts'],
          };

          const locPromptLines = [
            'Locate exact tight bounding boxes (0..1000 integers: ymin, xmin, ymax, xmax, and 1-indexed pageNumber) on this Cambridge A2 Key exam document.',
          ];
          if (missingNoticeQuestions.length > 0) {
            locPromptLines.push(
              'Find the printed notice/sign/text-message/email box (EXCLUDE A/B/C options) for each of these questions:',
              ...missingNoticeQuestions.map((m) => `- Question ${m.number}: "${m.hint}"`)
            );
          }
          if (missingStoryParts.length > 0) {
            locPromptLines.push(
              `Find the 3 story illustration picture frames ordered left-to-right for Writing Part(s): ${missingStoryParts.join(', ')}.`
            );
          }

          const locChain = [modelUsed, ...modelChain.filter((m) => m !== modelUsed)];
          const { result: locResponse } = await callWithRetryAndFallback({
            models: locChain,
            maxRetriesPerModel: 1,
            baseDelayMs: 900,
            invoke: (candidateModel) =>
              ai.models.generateContent({
                model: candidateModel,
                contents: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: normalizedMime,
                        data: cleanedBase64,
                      },
                    },
                    { text: locPromptLines.join('\n') },
                  ],
                },
                config: buildModelConfig(candidateModel, {
                  responseMimeType: 'application/json',
                  responseSchema: boxSchema,
                  maxOutputTokens: 4096,
                }),
              }),
          });

          const locRaw = (locResponse.text ?? '').trim();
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
              storyParts?: Array<{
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

            const storyMap = new Map<
              number,
              Array<{ box: [number, number, number, number]; page: number }>
            >();
            for (const sp of locParsed.storyParts || []) {
              if (typeof sp.partNumber !== 'number' || !Array.isArray(sp.boxes)) continue;
              const entries = sp.boxes
                .map((b) => ({ box: normalizeBox2D(b), page: extractPageNumber(b) ?? 1 }))
                .filter(
                  (e): e is { box: [number, number, number, number]; page: number } =>
                    Boolean(e.box)
                );
              if (entries.length > 0) {
                storyMap.set(sp.partNumber, entries);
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
              if (part.type === 'writing_pictures' && (!part.storyPictureBoxes || part.storyPictureBoxes.length === 0)) {
                const foundStory = storyMap.get(part.partNumber) ?? storyMap.values().next().value;
                if (foundStory && foundStory.length > 0) {
                  part.storyPictureBoxes = foundStory.map((e) => e.box);
                  part.storyPicturePages = foundStory.map((e) => e.page);
                }
              }
            });
          }
        } catch (locErr) {
          console.warn(
            '[scan-exam] Pass 2 visual box fallback skipped:',
            locErr instanceof Error ? locErr.message : locErr
          );
        }
      }

      const overallConfidence =
        typeof parsed.overallConfidence === 'number'
          ? Math.max(0, Math.min(1, parsed.overallConfidence))
          : 0.9;

      const skill = parsed.skill === 'listening' ? 'listening' : 'reading_writing';

      const draftExam: Exam = {
        id: `ceq-scanned-${Date.now()}`,
        title:
          parsed.title?.trim() ||
          `A2 Key Digital – ${fileName?.replace(/\.[^/.]+$/, '') || 'Scanned Test'}`,
        skill,
        durationMinutes:
          typeof parsed.durationMinutes === 'number' && parsed.durationMinutes > 0
            ? parsed.durationMinutes
            : skill === 'listening'
              ? 35
              : 60,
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
    console.log(`A2 Key Practice server listening on http://0.0.0.0:${PORT}`);
  });
}

createApp();
