import type { Exam, ScanResponsePayload, ScoreReport, WritingGradeInput } from '../types/exam';

const ADMIN_TOKEN_STORAGE_KEY = 'portal_admin_token';

export function getStoredAdminToken(): string | null {
  try {
    return sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredAdminToken(token: string): void {
  try {
    sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
  } catch {
    // Ignore storage unavailability
  }
}

export function clearStoredAdminToken(): void {
  try {
    sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  const token = getStoredAdminToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function parseJsonSafe<T>(res: Response): Promise<T & { error?: string }> {
  try {
    return (await res.json()) as T & { error?: string };
  } catch {
    return {} as T & { error?: string };
  }
}

export async function fetchAdminStatus(): Promise<{ enabled: boolean }> {
  const res = await fetch('/api/admin/status');
  if (!res.ok) {
    return { enabled: false };
  }
  const data = await parseJsonSafe<{ enabled?: boolean }>(res);
  return { enabled: Boolean(data.enabled) };
}

export async function loginAdmin(password: string): Promise<{ token: string; expiresAt: number }> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = await parseJsonSafe<{ token?: string; expiresAt?: number }>(res);
  if (!res.ok || !data.token || typeof data.expiresAt !== 'number') {
    throw new Error(data.error || 'Đăng nhập quản trị thất bại.');
  }
  setStoredAdminToken(data.token);
  return { token: data.token, expiresAt: data.expiresAt };
}

export function logoutAdmin(): void {
  clearStoredAdminToken();
}

/**
 * Fetches published exams stripped of answer keys from the server.
 * Never reads or writes exam payloads to localStorage.
 */
export async function fetchExams(): Promise<Exam[]> {
  const res = await fetch('/api/exams');
  const data = await parseJsonSafe<{ exams?: Exam[] }>(res);
  if (!res.ok || !Array.isArray(data.exams)) {
    throw new Error(data.error || 'Không thể tải danh sách đề thi từ máy chủ.');
  }
  return data.exams;
}

/**
 * Fetches full exam definitions (including answer keys and drafts) for authenticated Admins.
 */
export async function fetchAdminExams(): Promise<Exam[]> {
  const res = await fetch('/api/admin/exams', {
    headers: buildAuthHeaders(),
  });
  if (res.status === 401) {
    clearStoredAdminToken();
  }
  const data = await parseJsonSafe<{ exams?: Exam[] }>(res);
  if (!res.ok || !Array.isArray(data.exams)) {
    throw new Error(data.error || 'Không thể tải kho đề quản trị.');
  }
  return data.exams;
}

export async function saveExamsToServer(payload: Exam | Exam[]): Promise<Exam[]> {
  const res = await fetch('/api/exams', {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (res.status === 401) {
    clearStoredAdminToken();
  }
  const data = await parseJsonSafe<{ exams?: Exam[] }>(res);
  if (!res.ok || !Array.isArray(data.exams)) {
    throw new Error(data.error || 'Không thể lưu đề thi.');
  }
  return data.exams;
}

export async function deleteExamFromServer(examId: string): Promise<Exam[]> {
  const res = await fetch(`/api/exams/${encodeURIComponent(examId)}`, {
    method: 'DELETE',
    headers: buildAuthHeaders(),
  });
  if (res.status === 401) {
    clearStoredAdminToken();
  }
  const data = await parseJsonSafe<{ exams?: Exam[] }>(res);
  if (!res.ok || !Array.isArray(data.exams)) {
    throw new Error(data.error || 'Không thể xóa đề thi.');
  }
  return data.exams;
}

export async function fetchResults(): Promise<ScoreReport[]> {
  const res = await fetch('/api/results', {
    headers: buildAuthHeaders(),
  });
  if (res.status === 401) {
    clearStoredAdminToken();
  }
  const data = await parseJsonSafe<{ results?: ScoreReport[] }>(res);
  if (!res.ok || !Array.isArray(data.results)) {
    throw new Error(data.error || 'Không thể tải danh sách kết quả thi.');
  }
  return data.results;
}

export async function startExamAttempt(
  examId: string,
  guestName: string
): Promise<{ attemptId: string; startedAt: string; durationMinutes: number }> {
  const res = await fetch('/api/attempts/start', {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ examId, guestName }),
  });
  const data = await parseJsonSafe<{
    attemptId?: string;
    startedAt?: string;
    durationMinutes?: number;
  }>(res);
  if (!res.ok || !data.attemptId) {
    throw new Error(data.error || 'Không thể khởi tạo lượt làm bài trên máy chủ.');
  }
  return {
    attemptId: data.attemptId,
    startedAt: data.startedAt || new Date().toISOString(),
    durationMinutes: data.durationMinutes || 60,
  };
}

export async function submitExamAttempt(
  attemptId: string,
  answers: Record<string, string>
): Promise<ScoreReport> {
  const res = await fetch('/api/attempts/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ attemptId, answers }),
  });
  const data = await parseJsonSafe<{ report?: ScoreReport }>(res);
  if (!res.ok || !data.report) {
    throw new Error(data.error || 'Không thể nộp bài và chấm điểm trên máy chủ.');
  }
  return data.report;
}

export async function saveWritingGradesToServer(
  reportId: string,
  grades: WritingGradeInput[]
): Promise<{ report: ScoreReport; results: ScoreReport[] }> {
  const res = await fetch(`/api/admin/results/${encodeURIComponent(reportId)}/writing`, {
    method: 'PATCH',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ grades }),
  });
  if (res.status === 401) {
    clearStoredAdminToken();
  }
  const data = await parseJsonSafe<{ report?: ScoreReport; results?: ScoreReport[] }>(res);
  if (!res.ok || !data.report || !Array.isArray(data.results)) {
    throw new Error(data.error || 'Không thể lưu điểm bài Writing.');
  }
  return { report: data.report, results: data.results };
}

export async function fetchCandidateReportByAttemptId(attemptId: string): Promise<ScoreReport> {
  const trimmed = attemptId.trim();
  if (!trimmed) {
    throw new Error('Vui lòng nhập mã lượt làm bài (ví dụ: ATT-...).');
  }
  const res = await fetch(`/api/attempts/${encodeURIComponent(trimmed)}/report`);
  const data = await parseJsonSafe<{ report?: ScoreReport }>(res);
  if (!res.ok || !data.report) {
    throw new Error(data.error || 'Không tìm thấy báo cáo cho mã lượt làm bài này.');
  }
  return data.report;
}

export async function scanPaperExamWithGemini(params: {
  base64Data: string;
  mimeType: string;
  fileName: string;
}): Promise<ScanResponsePayload> {
  const res = await fetch('/api/scan-exam', {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(params),
  });
  if (res.status === 401) {
    clearStoredAdminToken();
  }
  const data = await parseJsonSafe<Partial<ScanResponsePayload>>(res);
  if (!res.ok || !data.exam) {
    throw new Error(data.error || 'Lỗi khi quét đề thi bằng Gemini Vision.');
  }
  return data as ScanResponsePayload;
}

export async function uploadAudioFileToServer(file: File): Promise<{
  url: string;
  fileName: string;
  size: number;
  mimeType: string;
}> {
  const res = await fetch('/api/admin/upload-audio', {
    method: 'POST',
    headers: buildAuthHeaders({
      'Content-Type': file.type || 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name),
    }),
    body: file,
  });
  if (res.status === 401) {
    clearStoredAdminToken();
  }
  const data = await parseJsonSafe<{
    url?: string;
    fileName?: string;
    size?: number;
    mimeType?: string;
  }>(res);
  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Không thể tải file audio lên máy chủ.');
  }
  return {
    url: data.url,
    fileName: data.fileName || file.name,
    size: data.size ?? file.size,
    mimeType: data.mimeType || file.type || 'audio/mpeg',
  };
}

export async function generateGeminiTtsAudio(params: {
  examId?: string;
  partNumber?: number;
  blockId?: string;
  text?: string;
}): Promise<{
  url: string;
  mimeType: string;
  cached: boolean;
  modelUsed: string;
}> {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    url?: string;
    mimeType?: string;
    cached?: boolean;
    modelUsed?: string;
  }>(res);
  if (!res.ok || !data.url) {
    throw new Error(
      data.error || 'Không thể tạo tệp âm thanh cho phần nghe này. Vui lòng thử lại hoặc báo giám thị.'
    );
  }
  return {
    url: data.url,
    mimeType: data.mimeType || 'audio/wav',
    cached: Boolean(data.cached),
    modelUsed: data.modelUsed || 'gemini-3.8-flash-lite-tts',
  };
}

