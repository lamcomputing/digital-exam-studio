/**
 * Production resilience utilities for Gemini Vision API calls:
 * - Transient error classification (503 high demand, 500, 504, 429 spike, network reset)
 * - Exponential backoff with jitter
 * - Automatic multi-model failover (e.g. gemini-4-hydrogen -> gemini-3.5-flash-lite)
 * - Clean user-facing error formatting
 */

export const DEFAULT_GEMINI_SCAN_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
] as const;

const DEPRECATED_MODEL_PATTERN = /^gemini-(?:1\.5|2\.0)-|^gemini-pro$/i;
const VALID_GEMINI_MODEL_PATTERN = /^gemini-[a-z0-9][a-z0-9._-]{1,80}$/i;

export function sanitizeGeminiModelName(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^['"`[\s]+|['"`\]\s]+$/g, '')
    .replace(/^models\//i, '')
    .trim();

  if (!cleaned) return null;
  if (DEPRECATED_MODEL_PATTERN.test(cleaned)) return null;
  if (!VALID_GEMINI_MODEL_PATTERN.test(cleaned)) return null;
  return cleaned;
}

export function resolveGeminiModelChain(envModels?: string): string[] {
  if (envModels && envModels.trim()) {
    const unwrapped = envModels.trim().replace(/^['"`\[]+|['"`\]]+$/g, '');
    const seen = new Set<string>();
    const parsed: string[] = [];

    for (const token of unwrapped.split(/[\s,;]+/)) {
      const safeModel = sanitizeGeminiModelName(token);
      if (safeModel && !seen.has(safeModel)) {
        seen.add(safeModel);
        parsed.push(safeModel);
      }
    }

    if (parsed.length > 0) return parsed;
  }
  return [...DEFAULT_GEMINI_SCAN_MODELS];
}

function extractErrorDetails(err: unknown): { statusCode?: number; message: string } {
  if (err && typeof err === 'object') {
    const anyErr = err as {
      status?: number;
      code?: number | string;
      message?: string;
      error?: { code?: number; status?: string; message?: string };
    };
    const msg =
      typeof anyErr.message === 'string'
        ? anyErr.message
        : typeof anyErr.error?.message === 'string'
          ? anyErr.error.message
          : String(err);

    const directStatus =
      typeof anyErr.status === 'number'
        ? anyErr.status
        : typeof anyErr.code === 'number'
          ? anyErr.code
          : typeof anyErr.error?.code === 'number'
            ? anyErr.error.code
            : undefined;

    if (directStatus) {
      return { statusCode: directStatus, message: msg };
    }

    // Parse embedded JSON error payload such as {"error":{"code":503,"status":"UNAVAILABLE",...}}
    const codeMatch = msg.match(/"code"\s*:\s*(\d{3})|\b(400|401|403|404|429|500|502|503|504)\b/);
    const statusCode = codeMatch ? Number(codeMatch[1] || codeMatch[2]) : undefined;
    return { statusCode, message: msg };
  }

  const msg = String(err ?? '');
  const codeMatch = msg.match(/"code"\s*:\s*(\d{3})|\b(400|401|403|404|429|500|502|503|504)\b/);
  return {
    statusCode: codeMatch ? Number(codeMatch[1] || codeMatch[2]) : undefined,
    message: msg,
  };
}

/**
 * Returns true if the error is temporary/retryable (503 UNAVAILABLE high demand,
 * 500/502/504 backend hiccup, 429 rate burst, or transient network drop).
 * Permanent errors (400 invalid argument, 403 API key invalid, 404 model not found) return false.
 */
export function isTransientGeminiError(err: unknown): boolean {
  const { statusCode, message } = extractErrorDetails(err);
  const upper = message.toUpperCase();

  if (
    upper.includes('API_KEY_INVALID') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('INVALID_ARGUMENT') ||
    statusCode === 400 ||
    statusCode === 401 ||
    statusCode === 403 ||
    statusCode === 404
  ) {
    return false;
  }

  if (
    statusCode === 429 ||
    statusCode === 500 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504
  ) {
    return true;
  }

  return (
    upper.includes('UNAVAILABLE') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('OVERLOADED') ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('DEADLINE_EXCEEDED') ||
    upper.includes('ECONNRESET') ||
    upper.includes('ETIMEDOUT') ||
    upper.includes('FETCH FAILED')
  );
}

export interface RetryFallbackOptions<T> {
  models: string[];
  invoke: (modelName: string, attemptIndex: number) => Promise<T>;
  maxRetriesPerModel?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (info: {
    model: string;
    attempt: number;
    delayMs: number;
    reason: string;
  }) => void;
  onModelFailover?: (info: { fromModel: string; toModel: string; reason: string }) => void;
}

export interface RetryFallbackResult<T> {
  result: T;
  modelUsed: string;
  attempts: number;
  fellBack: boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Executes a Gemini API call with exponential backoff + jitter on transient failures
 * and automatic failover across a prioritized list of compatible models.
 */
export async function callWithRetryAndFallback<T>(
  options: RetryFallbackOptions<T>
): Promise<RetryFallbackResult<T>> {
  const {
    models,
    invoke,
    maxRetriesPerModel = 2,
    baseDelayMs = 1100,
    sleep = defaultSleep,
    onRetry,
    onModelFailover,
  } = options;

  if (!models || models.length === 0) {
    throw new Error('No Gemini models configured.');
  }

  let totalAttempts = 0;
  let lastError: unknown;

  for (let mIdx = 0; mIdx < models.length; mIdx++) {
    const model = models[mIdx];
    const maxAttemptsForThisModel = mIdx === 0 ? maxRetriesPerModel + 1 : Math.max(2, maxRetriesPerModel);

    for (let attempt = 0; attempt < maxAttemptsForThisModel; attempt++) {
      totalAttempts += 1;
      try {
        const result = await invoke(model, attempt);
        return {
          result,
          modelUsed: model,
          attempts: totalAttempts,
          fellBack: mIdx > 0,
        };
      } catch (err) {
        lastError = err;
        const transient = isTransientGeminiError(err);
        const { message } = extractErrorDetails(err);

        if (!transient) {
          throw err;
        }

        const upperMsg = message.toUpperCase();
        const isDailyQuotaError =
          upperMsg.includes('PER DAY') ||
          upperMsg.includes('DAILY') ||
          /RETRY IN \d+H/i.test(message);

        const hasMoreRetriesOnSameModel =
          !isDailyQuotaError && attempt < maxAttemptsForThisModel - 1;
        if (hasMoreRetriesOnSameModel) {
          const jitter = Math.round(Math.random() * 350);
          const delayMs = baseDelayMs * Math.pow(2, attempt) + jitter;
          onRetry?.({
            model,
            attempt: attempt + 1,
            delayMs,
            reason: message.slice(0, 140),
          });
          await sleep(delayMs);
        } else if (mIdx < models.length - 1) {
          onModelFailover?.({
            fromModel: model,
            toModel: models[mIdx + 1],
            reason: message.slice(0, 140),
          });
          break;
        } else if (isDailyQuotaError) {
          break;
        }
      }
    }
  }

  throw lastError ?? new Error('All Gemini Vision models are temporarily unavailable.');
}

/**
 * Translates raw Gemini SDK errors into clear, actionable Vietnamese HTTP responses.
 */
export function formatUserFriendlyGeminiError(err: unknown): {
  status: number;
  message: string;
  retryable: boolean;
} {
  const { statusCode, message } = extractErrorDetails(err);
  const upper = message.toUpperCase();

  if (statusCode === 403 || upper.includes('API_KEY_INVALID') || upper.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      retryable: false,
      message:
        'GEMINI_API_KEY không hợp lệ hoặc thiếu quyền truy cập. Vui lòng kiểm tra lại khóa API trong bảng Settings > Secrets.',
    };
  }

  if (statusCode === 503 || upper.includes('UNAVAILABLE') || upper.includes('HIGH DEMAND')) {
    return {
      status: 503,
      retryable: true,
      message:
        'Hệ thống AI đang có lượng truy cập tăng đột biến (lỗi 503 tạm thời). Máy chủ đã tự động thử lại nhiều lần và chuyển sang model dự phòng nhưng vẫn quá tải. Vui lòng bấm "Thử quét lại ngay" sau 5–10 giây, hoặc dùng tab "Soạn & Sửa đề thủ công".',
    };
  }

  if (statusCode === 429 || upper.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      retryable: true,
      message:
        'Đã vượt quá giới hạn tần suất gọi API miễn phí (429). Vui lòng đợi khoảng 30–60 giây rồi bấm "Thử quét lại ngay", hoặc nâng cấp lên Paid API Key trong Settings > Secrets để tăng hạn mức.',
    };
  }

  if (statusCode === 504 || upper.includes('DEADLINE_EXCEEDED') || upper.includes('ETIMEDOUT')) {
    return {
      status: 504,
      retryable: true,
      message:
        'Thời gian phản hồi từ AI quá lâu (Timeout). Nếu bạn đang quét PDF nhiều trang, hãy chọn quét từng trang riêng lẻ (Khuyên dùng) hoặc bấm "Thử quét lại ngay".',
    };
  }

  if (
    (statusCode === 400 || statusCode === 404) &&
    (upper.includes('UNEXPECTED MODEL NAME') ||
      (upper.includes('MODEL') && (upper.includes('NOT FOUND') || upper.includes('INVALID'))))
  ) {
    return {
      status: statusCode,
      retryable: false,
      message:
        'Cấu hình tên model Gemini không hợp lệ. Vui lòng xóa biến GEMINI_SCAN_MODELS trong Settings > Secrets (hoặc đặt đúng giá trị không có dấu ngoặc kép: gemini-4-hydrogen,gemini-3.5-flash-lite) rồi thử quét lại.',
    };
  }

  return {
    status: statusCode && statusCode >= 400 && statusCode < 600 ? statusCode : 500,
    retryable: isTransientGeminiError(err),
    message: `Không thể phân tích đề thi bằng Gemini Vision: ${message}`,
  };
}
