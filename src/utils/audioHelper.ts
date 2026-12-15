import type { Exam, ExamPart } from '../types/exam';

export const ALLOWED_AUDIO_EXTENSIONS = ['.mp3', '.m4a', '.wav'] as const;
export const AUDIO_ACCEPT_ATTR = '.mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/wav';
export const MAX_AUDIO_FILE_SIZE_MB = 20;

const SAFE_UPLOAD_URL_REGEX = /^\/uploads\/[a-zA-Z0-9._-]+\.(mp3|m4a|wav)$/i;

/**
 * Validates that an audio URL is either a safe server-hosted `/uploads/*.{mp3,m4a,wav}` path
 * or an explicit `http://` / `https://` URL. Strictly rejects `javascript:`, `data:`, `file:`,
 * and path traversal sequences.
 */
export function isValidAudioUrl(raw: string | undefined | null): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;

  if (trimmed.startsWith('/uploads/')) {
    if (trimmed.includes('..') || trimmed.includes('\\')) return false;
    return SAFE_UPLOAD_URL_REGEX.test(trimmed);
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeAudioUrl(raw: string | undefined | null): string | undefined {
  if (!isValidAudioUrl(raw)) return undefined;
  return (raw as string).trim();
}

/**
 * Resolves the effective native audio URL for an ExamPart:
 * prefers part-level `audioUrl`, falling back to exam-level `audioUrl`.
 */
export function resolvePartAudioUrl(
  part?: Pick<ExamPart, 'audioUrl'> | null,
  exam?: Pick<Exam, 'audioUrl'> | null
): string | undefined {
  return sanitizeAudioUrl(part?.audioUrl) || sanitizeAudioUrl(exam?.audioUrl);
}

/**
 * Checks whether the current browser environment exposes a usable Web Speech API.
 */
export function detectWebSpeechSupport(env?: {
  speechSynthesis?: unknown;
  SpeechSynthesisUtterance?: unknown;
  userAgent?: string;
}): { supported: boolean; isMobile: boolean; reason?: string } {
  const hasWindow = typeof window !== 'undefined';
  const synth = env
    ? env.speechSynthesis
    : hasWindow
      ? (window as unknown as { speechSynthesis?: unknown }).speechSynthesis
      : undefined;
  const UtteranceCtor = env
    ? env.SpeechSynthesisUtterance
    : hasWindow
      ? (window as unknown as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance
      : undefined;
  const ua = env?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const isMobile = isLikelyMobileUserAgent(ua);

  const synthObj = synth as { speak?: unknown; cancel?: unknown } | undefined;
  if (
    !synthObj ||
    typeof synthObj.speak !== 'function' ||
    typeof synthObj.cancel !== 'function' ||
    typeof UtteranceCtor !== 'function'
  ) {
    return {
      supported: false,
      isMobile,
      reason: 'Trình duyệt trên thiết bị này không hỗ trợ Web Speech API.',
    };
  }

  // Known mobile in-app WebViews where speechSynthesis is frequently silent or unresponsive
  if (/FBAN|FBAV|Instagram|Line\/|Zalo|MicroMessenger|wv\)/i.test(ua)) {
    return {
      supported: false,
      isMobile: true,
      reason: 'Trình duyệt tích hợp trên di động thường không hỗ trợ giọng đọc hệ thống.',
    };
  }

  return { supported: true, isMobile };
}

export function isLikelyMobileUserAgent(ua: string): boolean {
  return /Android|iPhone|iPad|iPod|Mobile|CriOS|FxiOS/i.test(ua || '');
}

/**
 * Extracts a short, human-readable audio source label for badges/tooltips.
 */
export function getAudioSourceDisplayName(url: string): string {
  const trimmed = url.trim();
  if (trimmed.startsWith('/uploads/')) {
    return trimmed.slice('/uploads/'.length);
  }
  try {
    const parsed = new URL(trimmed);
    const lastSegment = parsed.pathname.split('/').filter(Boolean).pop();
    return lastSegment ? `${parsed.hostname}/.../${lastSegment}` : parsed.hostname;
  } catch {
    return trimmed;
  }
}
