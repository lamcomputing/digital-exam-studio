import type { Exam, NormalizedBox2D } from '../types/exam.ts';

export interface PixelCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Validates and clamps a raw [ymin, xmin, ymax, xmax] bounding box into Gemini's 0..1000 space.
 * Rejects malformed or degenerate boxes (< 15 units wide/tall).
 */
export function normalizeBox2D(raw: unknown): NormalizedBox2D | undefined {
  let nums: number[];
  if (Array.isArray(raw) && raw.length === 4) {
    nums = raw.map((v) => Number(v));
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (
      obj.ymin === undefined ||
      obj.xmin === undefined ||
      obj.ymax === undefined ||
      obj.xmax === undefined
    ) {
      return undefined;
    }
    nums = [Number(obj.ymin), Number(obj.xmin), Number(obj.ymax), Number(obj.xmax)];
  } else {
    return undefined;
  }

  if (nums.some((n) => !Number.isFinite(n))) return undefined;

  const ymin = Math.max(0, Math.min(1000, Math.round(nums[0])));
  const xmin = Math.max(0, Math.min(1000, Math.round(nums[1])));
  const ymax = Math.max(0, Math.min(1000, Math.round(nums[2])));
  const xmax = Math.max(0, Math.min(1000, Math.round(nums[3])));

  if (ymax - ymin < 15 || xmax - xmin < 15) return undefined;
  return [ymin, xmin, ymax, xmax];
}

/**
 * Converts a normalized [ymin, xmin, ymax, xmax] (0..1000) box into source image pixel coordinates
 * with optional gentle padding so printed notice/picture borders are preserved cleanly.
 */
export function box2DToPixelRect(
  box: NormalizedBox2D,
  imgWidth: number,
  imgHeight: number,
  paddingPx = 6
): PixelCropRect {
  const [ymin, xmin, ymax, xmax] = box;
  const rawX1 = (xmin / 1000) * imgWidth;
  const rawY1 = (ymin / 1000) * imgHeight;
  const rawX2 = (xmax / 1000) * imgWidth;
  const rawY2 = (ymax / 1000) * imgHeight;

  const sx = Math.max(0, Math.floor(rawX1 - paddingPx));
  const sy = Math.max(0, Math.floor(rawY1 - paddingPx));
  const ex = Math.min(imgWidth, Math.ceil(rawX2 + paddingPx));
  const ey = Math.min(imgHeight, Math.ceil(rawY2 + paddingPx));

  return {
    sx,
    sy,
    sw: Math.max(1, ex - sx),
    sh: Math.max(1, ey - sy),
  };
}

/**
 * Loads an image data URL into an HTMLImageElement in the browser.
 */
export function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể tải ảnh gốc để cắt vùng hình ảnh.'));
    img.src = dataUrl;
  });
}

/**
 * Crops a normalized [ymin, xmin, ymax, xmax] region from an already-loaded HTMLImageElement
 * into a crisp, compact JPEG data URL (max 920px wide for fast JSON persistence).
 */
export function cropRegionFromImage(
  img: HTMLImageElement,
  box: NormalizedBox2D,
  paddingPx = 6
): string {
  const rect = box2DToPixelRect(box, img.naturalWidth, img.naturalHeight, paddingPx);
  const maxDim = 920;
  const scale = rect.sw > maxDim ? maxDim / rect.sw : 1;
  const outW = Math.max(1, Math.round(rect.sw * scale));
  const outH = Math.max(1, Math.round(rect.sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, outW, outH);
  return canvas.toDataURL('image/jpeg', 0.9);
}

/**
 * Extracts optional 1-indexed pageNumber from a raw Gemini box object.
 */
export function extractPageNumber(raw: unknown): number | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const val = Number((raw as Record<string, unknown>).pageNumber);
  if (Number.isFinite(val) && val >= 1) {
    return Math.round(val);
  }
  return undefined;
}

/**
 * Automatically crops every detected visualBox (e.g. Part 1 notices/signs) and
 * storyPictureBoxes (e.g. Writing Part 7 3-picture panels) from 1 or more rendered page images
 * (supporting both direct PNG/JPG uploads and client-rendered PDF pages).
 */
export async function autoCropExamVisualsFromPages(
  exam: Exam,
  pageImageDataUrls: string[]
): Promise<{ exam: Exam; croppedCount: number }> {
  if (!pageImageDataUrls || pageImageDataUrls.length === 0) {
    return { exam, croppedCount: 0 };
  }

  const loadedImgs = await Promise.all(pageImageDataUrls.map((url) => loadImageElement(url)));
  const getPageImg = (pageNum?: number): HTMLImageElement => {
    const idx = Math.max(0, Math.min(loadedImgs.length - 1, (pageNum ?? 1) - 1));
    return loadedImgs[idx];
  };

  let croppedCount = 0;

  const updatedParts = exam.parts.map((part) => {
    let storyImages = part.storyImages;
    if (Array.isArray(part.storyPictureBoxes) && part.storyPictureBoxes.length > 0) {
      const crops: string[] = [];
      part.storyPictureBoxes.forEach((box, idx) => {
        const valid = normalizeBox2D(box);
        if (!valid) return;
        const pageNum = part.storyPicturePages?.[idx] ?? 1;
        const cropped = cropRegionFromImage(getPageImg(pageNum), valid, 6);
        if (cropped) {
          crops.push(cropped);
          croppedCount += 1;
        }
      });
      if (crops.length > 0) {
        storyImages = crops;
      }
    }

    const updatedQuestions = part.questions.map((q) => {
      if (!q.visualBox) return q;
      const valid = normalizeBox2D(q.visualBox);
      if (!valid) return q;
      const cropped = cropRegionFromImage(getPageImg(q.visualPage ?? 1), valid, 6);
      if (!cropped) return q;
      croppedCount += 1;
      return {
        ...q,
        visualBox: valid,
        visualPage: q.visualPage ?? 1,
        cardImageDataUrl: cropped,
      };
    });

    return {
      ...part,
      storyImages,
      questions: updatedQuestions,
    };
  });

  return {
    exam: {
      ...exam,
      parts: updatedParts,
    },
    croppedCount,
  };
}

/**
 * Convenience wrapper for single-page image uploads.
 */
export async function autoCropExamVisuals(
  exam: Exam,
  sourceImageDataUrl: string,
  mimeType: string
): Promise<{ exam: Exam; croppedCount: number }> {
  if (!sourceImageDataUrl || mimeType === 'application/pdf') {
    return { exam, croppedCount: 0 };
  }
  return autoCropExamVisualsFromPages(exam, [sourceImageDataUrl]);
}
