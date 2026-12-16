import crypto from 'crypto';
import type { Exam, ExamPart, ExamQuestion, ScoreReport } from '../src/types/exam.ts';

export const ADMIN_TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
export const LOGIN_MAX_FAILED_ATTEMPTS = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const LATE_SUBMISSION_GRACE_SEC = 120; // 2 minutes

export interface AdminTokenPayload {
  sub: 'admin';
  iat: number;
  exp: number;
  jti: string;
}

/**
 * Constant-time password comparison using SHA-256 digests so differing lengths
 * never leak timing information or throw in crypto.timingSafeEqual.
 */
export function verifyAdminPassword(
  inputPassword: string,
  configuredPassword: string
): boolean {
  if (
    typeof inputPassword !== 'string' ||
    typeof configuredPassword !== 'string' ||
    configuredPassword.length === 0 ||
    inputPassword.length === 0
  ) {
    return false;
  }
  const inputDigest = crypto.createHash('sha256').update(inputPassword, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(configuredPassword, 'utf8').digest();
  return crypto.timingSafeEqual(inputDigest, expectedDigest);
}

/**
 * Mints a compact HMAC-SHA256 signed admin bearer token with 8-hour default expiry.
 */
export function signAdminToken(
  secret: string,
  nowMs: number = Date.now(),
  ttlMs: number = ADMIN_TOKEN_TTL_MS
): { token: string; expiresAt: number } {
  const payload: AdminTokenPayload = {
    sub: 'admin',
    iat: nowMs,
    exp: nowMs + ttlMs,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');
  return {
    token: `${payloadB64}.${sigB64}`,
    expiresAt: payload.exp,
  };
}

/**
 * Verifies an HMAC-SHA256 signed admin bearer token and enforces expiration.
 */
export function verifyAdminToken(
  token: string,
  secret: string,
  nowMs: number = Date.now()
): { valid: true; payload: AdminTokenPayload } | { valid: false; reason: string } {
  if (!token || typeof token !== 'string' || !secret) {
    return { valid: false, reason: 'missing_token' };
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'malformed_token' };
  }
  const [payloadB64, sigB64] = parts;

  const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest();
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return { valid: false, reason: 'invalid_signature' };
  }

  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    return { valid: false, reason: 'invalid_signature' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'invalid_payload' };
  }

  const payload = parsed as Partial<AdminTokenPayload> | null;
  if (
    !payload ||
    payload.sub !== 'admin' ||
    typeof payload.exp !== 'number' ||
    typeof payload.iat !== 'number' ||
    typeof payload.jti !== 'string'
  ) {
    return { valid: false, reason: 'invalid_payload' };
  }

  if (payload.exp <= nowMs) {
    return { valid: false, reason: 'expired' };
  }

  return { valid: true, payload: payload as AdminTokenPayload };
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

/**
 * In-memory sliding-window rate limiter for failed admin login attempts per IP.
 */
export function createLoginRateLimiter(options?: {
  maxAttempts?: number;
  windowMs?: number;
  maxTrackedIps?: number;
}) {
  const maxAttempts = options?.maxAttempts ?? LOGIN_MAX_FAILED_ATTEMPTS;
  const windowMs = options?.windowMs ?? LOGIN_WINDOW_MS;
  const maxTrackedIps = options?.maxTrackedIps ?? 2000;
  const attemptsByIp = new Map<string, number[]>();

  const prune = (ip: string, nowMs: number): number[] => {
    const cutoff = nowMs - windowMs;
    const existing = attemptsByIp.get(ip);
    if (!existing) return [];
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      attemptsByIp.delete(ip);
    } else {
      attemptsByIp.set(ip, active);
    }
    return active;
  };

  return {
    check(ip: string, nowMs: number = Date.now()) {
      const active = prune(ip, nowMs);
      if (active.length >= maxAttempts) {
        const oldest = active[0];
        const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
        return { allowed: false, retryAfterSec, remaining: 0 };
      }
      return { allowed: true, retryAfterSec: 0, remaining: maxAttempts - active.length };
    },

    recordFailure(ip: string, nowMs: number = Date.now()) {
      const active = prune(ip, nowMs);
      if (!attemptsByIp.has(ip) && attemptsByIp.size >= maxTrackedIps) {
        const oldestKey = attemptsByIp.keys().next().value;
        if (oldestKey !== undefined) attemptsByIp.delete(oldestKey);
      }
      active.push(nowMs);
      attemptsByIp.set(ip, active);
      const locked = active.length >= maxAttempts;
      const retryAfterSec = locked
        ? Math.max(1, Math.ceil((active[0] + windowMs - nowMs) / 1000))
        : 0;
      return {
        locked,
        retryAfterSec,
        remaining: Math.max(0, maxAttempts - active.length),
      };
    },

    reset(ip: string) {
      attemptsByIp.delete(ip);
    },
  };
}

/**
 * Strips all answer keys, confidence metadata, explanations, and original paper rubrics
 * from an exam before sending it to unauthenticated candidates.
 */
export function sanitizeExamForPublic(exam: Exam): Exam {
  const { overallConfidence: _overallConf, ...publicExamBase } = exam;
  const publicParts: ExamPart[] = exam.parts.map((part) => {
    const {
      confidence: _partConf,
      originalPaperInstruction: _origInstr,
      audioScript,
      blocks,
      ...publicPartBase
    } = part;

    const partHasAudio = Boolean(
      (part.audioUrl && part.audioUrl.trim()) ||
        (audioScript && audioScript.trim()) ||
        (exam.audioUrl && exam.audioUrl.trim())
    );

    const publicBlocks = Array.isArray(blocks)
      ? blocks.map((blk) => {
          const { audioScript: blkScript, ...publicBlkBase } = blk;
          if (blk.type === 'audio' || blk.audioUrl || blkScript) {
            return {
              ...publicBlkBase,
              hasAudio: Boolean(
                (blk.audioUrl && blk.audioUrl.trim()) || (blkScript && blkScript.trim())
              ),
            };
          }
          return publicBlkBase;
        })
      : blocks;

    const publicQuestions: ExamQuestion[] = part.questions.map((q) => {
      const {
        correct: _correct,
        correctList: _correctList,
        answerSource: _answerSource,
        confidence: _qConf,
        explanation: _explanation,
        ...publicQuestionBase
      } = q;
      return publicQuestionBase;
    });

    return {
      ...publicPartBase,
      hasAudio: partHasAudio,
      ...(publicBlocks !== undefined ? { blocks: publicBlocks } : {}),
      questions: publicQuestions,
    };
  });

  return {
    ...publicExamBase,
    parts: publicParts,
  };
}

/**
 * Returns only published exams stripped of all answer keys for public consumption.
 */
export function filterPublicExams(exams: Exam[]): Exam[] {
  return exams
    .filter((exam) => exam.status !== 'draft')
    .map((exam) => sanitizeExamForPublic(exam));
}

/**
 * Returns true if the submission happened after exam duration + 2-minute grace period.
 */
export function isSubmissionLate(
  startedAtMs: number,
  submittedAtMs: number,
  durationMinutes: number,
  graceSec: number = LATE_SUBMISSION_GRACE_SEC
): boolean {
  const elapsedSec = Math.max(0, Math.floor((submittedAtMs - startedAtMs) / 1000));
  return elapsedSec > durationMinutes * 60 + graceSec;
}

export interface AttemptRecordLike {
  id: string;
  startedAtMs: number;
  durationMinutes: number;
  submittedAtMs?: number;
}

/**
 * Trims the attempts array safely when it exceeds maxCount:
 * - NEVER evicts active in-progress attempts (not submitted and still within duration + grace period).
 * - Only evicts the oldest already-submitted or expired attempts.
 * Assumes `attempts` is ordered newest-first.
 */
export function evictFinishedOrExpiredAttempts<T extends AttemptRecordLike>(
  attempts: T[],
  maxCount: number,
  nowMs: number = Date.now()
): T[] {
  if (attempts.length <= maxCount) {
    return attempts;
  }

  let activeCount = 0;
  const isActiveFlags = attempts.map((a) => {
    const active =
      typeof a.submittedAtMs !== 'number' && !isSubmissionLate(a.startedAtMs, nowMs, a.durationMinutes);
    if (active) activeCount += 1;
    return active;
  });

  const allowedEvictable = Math.max(0, maxCount - activeCount);
  let keptEvictable = 0;
  const result: T[] = [];

  for (let i = 0; i < attempts.length; i++) {
    if (isActiveFlags[i]) {
      result.push(attempts[i]);
    } else if (keptEvictable < allowedEvictable) {
      result.push(attempts[i]);
      keptEvictable += 1;
    }
  }

  return result;
}

/**
 * Hides expected answers and answer explanations from a candidate's ScoreReport
 * unless the exam explicitly enables `showAnswersAfterSubmit`.
 */
export function sanitizeReportForCandidate(
  report: ScoreReport,
  showAnswersAfterSubmit: boolean
): ScoreReport {
  if (showAnswersAfterSubmit) {
    return {
      ...report,
      answersVisible: true,
    };
  }
  return {
    ...report,
    answersVisible: false,
    details: report.details.map((detail) => {
      const { expected: _expected, explanation: _explanation, ...rest } = detail;
      return rest;
    }),
  };
}
