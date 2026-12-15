import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

export const MAX_AUDIO_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

export type AllowedAudioExt = '.mp3' | '.m4a' | '.wav';

const EXT_TO_MIME: Record<AllowedAudioExt, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
};

const MIME_TO_EXT: Record<string, AllowedAudioExt> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/m4a': '.m4a',
  'audio/aac': '.m4a',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
};

const SAFE_UPLOAD_FILENAME_REGEX = /^[a-zA-Z0-9._-]+\.(mp3|m4a|wav)$/i;

export function resolveUploadsDir(baseRootDir: string): string {
  const preferred = path.resolve(baseRootDir, 'uploads');
  try {
    if (!fs.existsSync(preferred)) {
      fs.mkdirSync(preferred, { recursive: true });
    }
    fs.accessSync(preferred, fs.constants.W_OK);
    return preferred;
  } catch {
    const fallback = path.join(os.tmpdir(), 'digital-exam-portal-uploads');
    if (!fs.existsSync(fallback)) {
      fs.mkdirSync(fallback, { recursive: true });
    }
    return fallback;
  }
}

function hasAudioMagicBytes(buffer: Buffer, ext: AllowedAudioExt): boolean {
  if (buffer.length < 12) return false;

  // Reject obvious text/markup spoofing payloads immediately
  const headAscii = buffer.subarray(0, Math.min(64, buffer.length)).toString('ascii').trimStart().toLowerCase();
  if (
    headAscii.startsWith('<!doctype') ||
    headAscii.startsWith('<html') ||
    headAscii.startsWith('<svg') ||
    headAscii.startsWith('<script') ||
    headAscii.startsWith('<?xml')
  ) {
    return false;
  }

  if (ext === '.wav') {
    const riff = buffer.subarray(0, 4).toString('ascii');
    const wave = buffer.subarray(8, 12).toString('ascii');
    return riff === 'RIFF' && wave === 'WAVE';
  }

  if (ext === '.m4a') {
    // ISO Base Media container has 'ftyp' box header at offset 4
    const ftyp = buffer.subarray(4, 8).toString('ascii');
    return ftyp === 'ftyp';
  }

  // .mp3: ID3v2 tag header or MPEG audio frame sync (possibly after small zero padding)
  const scanLimit = Math.min(buffer.length - 3, 512);
  for (let i = 0; i <= scanLimit; i++) {
    if (buffer[i] === 0x49 && buffer[i + 1] === 0x44 && buffer[i + 2] === 0x33) {
      return true; // "ID3"
    }
    if (buffer[i] === 0xff && (buffer[i + 1] & 0xe0) === 0xe0) {
      return true; // MPEG frame sync
    }
    // Only allow skipping leading null padding
    if (buffer[i] !== 0x00) {
      break;
    }
  }
  return false;
}

export function validateAudioUpload(
  buffer: Buffer,
  originalName?: string,
  contentType?: string
):
  | { ok: true; ext: AllowedAudioExt; mimeType: string }
  | { ok: false; status: number; error: string } {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, status: 400, error: 'File audio trống hoặc không hợp lệ.' };
  }
  if (buffer.length > MAX_AUDIO_UPLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'Dung lượng file audio vượt quá giới hạn 20MB. Vui lòng nén nhỏ hơn rồi thử lại.',
    };
  }

  let ext: AllowedAudioExt | null = null;
  if (originalName) {
    const lowerExt = path.extname(originalName.trim()).toLowerCase();
    if (lowerExt === '.mp3' || lowerExt === '.m4a' || lowerExt === '.wav') {
      ext = lowerExt;
    } else if (lowerExt) {
      return {
        ok: false,
        status: 400,
        error: 'Định dạng file không được hỗ trợ. Chỉ chấp nhận .mp3, .m4a hoặc .wav.',
      };
    }
  }

  if (!ext && contentType) {
    const cleanMime = contentType.split(';')[0].trim().toLowerCase();
    ext = MIME_TO_EXT[cleanMime] || null;
  }

  if (!ext) {
    return {
      ok: false,
      status: 400,
      error: 'Không xác định được định dạng audio. Vui lòng chọn file .mp3, .m4a hoặc .wav.',
    };
  }

  if (!hasAudioMagicBytes(buffer, ext)) {
    return {
      ok: false,
      status: 400,
      error: `Nội dung file không khớp định dạng âm thanh ${ext.toUpperCase()} hợp lệ.`,
    };
  }

  return {
    ok: true,
    ext,
    mimeType: EXT_TO_MIME[ext],
  };
}

export function saveAudioBufferAtomic(
  uploadsDir: string,
  buffer: Buffer,
  ext: AllowedAudioExt,
  prefix: 'audio' | 'tts' = 'audio',
  deterministicKey?: string
): { fileName: string; url: string; filePath: string } {
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }

  const fileName = deterministicKey
    ? `${prefix}-${deterministicKey.replace(/[^a-zA-Z0-9_-]/g, '')}${ext}`
    : `${prefix}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;

  const resolvedDir = path.resolve(uploadsDir);
  const filePath = path.resolve(resolvedDir, fileName);
  if (!filePath.startsWith(resolvedDir + path.sep)) {
    throw new Error('Đường dẫn lưu file audio không hợp lệ.');
  }

  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup errors
    }
    throw err;
  }

  return {
    fileName,
    url: `/uploads/${fileName}`,
    filePath,
  };
}

export function resolveSafeUploadFilePath(
  uploadsDir: string,
  rawFilename: string
): { ok: true; filePath: string; mimeType: string } | { ok: false } {
  if (
    typeof rawFilename !== 'string' ||
    rawFilename.includes('..') ||
    rawFilename.includes('/') ||
    rawFilename.includes('\\') ||
    !SAFE_UPLOAD_FILENAME_REGEX.test(rawFilename)
  ) {
    return { ok: false };
  }

  const resolvedDir = path.resolve(uploadsDir);
  const filePath = path.resolve(resolvedDir, rawFilename);
  if (!filePath.startsWith(resolvedDir + path.sep)) {
    return { ok: false };
  }

  const ext = path.extname(rawFilename).toLowerCase() as AllowedAudioExt;
  const mimeType = EXT_TO_MIME[ext];
  if (!mimeType) return { ok: false };

  return { ok: true, filePath, mimeType };
}
