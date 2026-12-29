/**
 * Keeps an unfinished exam in the browser so a reload, crash or flat battery
 * does not lose the candidate's answers. Holds only the candidate's own input.
 */
const KEY_PREFIX = 'portal_exam_draft:v1:';
export const DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface SavedNoteItem {
  id: string;
  quote: string;
  partNumber: number;
}

export interface ExamDraft {
  attemptId: string | null;
  startedAtMs: number;
  savedAtMs: number;
  currentPartIdx: number;
  activeQuestionNumber: number | null;
  answers: Record<string, string>;
  flagged: Record<string, boolean>;
  notesText: string;
  savedQuotes: SavedNoteItem[];
  audioPlays: Record<number, number>;
}

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

function getBrowserStorage(): DraftStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function draftKey(examId: string, guestName: string): string {
  const name = guestName.trim().replace(/\s+/g, ' ').normalize('NFC').toLowerCase();
  return `${KEY_PREFIX}${examId}:${name}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseDraft(raw: string | null, nowMs: number): ExamDraft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Partial<ExamDraft>;
    if (
      !isRecord(d) ||
      !isRecord(d.answers) ||
      typeof d.startedAtMs !== 'number' ||
      typeof d.savedAtMs !== 'number' ||
      nowMs - d.savedAtMs > DRAFT_MAX_AGE_MS
    ) {
      return null;
    }
    return {
      attemptId: typeof d.attemptId === 'string' ? d.attemptId : null,
      startedAtMs: d.startedAtMs,
      savedAtMs: d.savedAtMs,
      currentPartIdx: typeof d.currentPartIdx === 'number' ? d.currentPartIdx : 0,
      activeQuestionNumber:
        typeof d.activeQuestionNumber === 'number' ? d.activeQuestionNumber : null,
      answers: d.answers as Record<string, string>,
      flagged: isRecord(d.flagged) ? (d.flagged as Record<string, boolean>) : {},
      notesText: typeof d.notesText === 'string' ? d.notesText : '',
      savedQuotes: Array.isArray(d.savedQuotes) ? d.savedQuotes : [],
      audioPlays: isRecord(d.audioPlays) ? (d.audioPlays as Record<number, number>) : {},
    };
  } catch {
    return null;
  }
}

export function loadExamDraft(
  examId: string,
  guestName: string,
  storage: DraftStorage | null = getBrowserStorage(),
  nowMs: number = Date.now()
): ExamDraft | null {
  if (!storage) return null;
  try {
    // Shared exam-room computers: drop every expired or unreadable draft, not only this one
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key?.startsWith(KEY_PREFIX) && !parseDraft(storage.getItem(key), nowMs)) {
        storage.removeItem(key);
      }
    }
    return parseDraft(storage.getItem(draftKey(examId, guestName)), nowMs);
  } catch {
    return null;
  }
}

/** Returns false when the browser refused to store the draft (full or blocked storage). */
export function saveExamDraft(
  examId: string,
  guestName: string,
  draft: ExamDraft,
  storage: DraftStorage | null = getBrowserStorage()
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(draftKey(examId, guestName), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearExamDraft(
  examId: string,
  guestName: string,
  storage: DraftStorage | null = getBrowserStorage()
): void {
  try {
    storage?.removeItem(draftKey(examId, guestName));
  } catch {
    // Storage unavailable: nothing to clear
  }
}

/** Remaining time from the original start, so reloading never adds exam time. */
export function getRemainingSec(
  startedAtMs: number,
  durationMinutes: number,
  nowMs: number = Date.now()
): number {
  const total = durationMinutes * 60;
  return Math.min(total, Math.max(0, total - Math.floor((nowMs - startedAtMs) / 1000)));
}
