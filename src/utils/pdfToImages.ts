import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface RenderedPdfPage {
  pageNumber: number; // 1-indexed
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Renders PDF pages to crisp PNG/JPEG data URLs entirely client-side using pdf.js
 * so Gemini Vision scanning, bounding-box overlays, and automatic/manual cropping
 * work identically on PDF exam papers and image files.
 */
export async function renderPdfFileToPageImages(
  file: File,
  options?: { maxPages?: number; scale?: number }
): Promise<{ pages: RenderedPdfPage[]; totalPages: number }> {
  const maxPages = options?.maxPages ?? 20;
  const scale = options?.scale ?? 1.85;
  const arrayBuffer = await file.arrayBuffer();

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;
  const count = Math.min(totalPages, maxPages);
  const pages: RenderedPdfPage[] = [];

  for (let p = 1; p <= count; p++) {
    const page = await pdfDoc.getPage(p);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Trình duyệt không hỗ trợ Canvas 2D để hiển thị trang PDF.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      viewport,
      canvas,
    }).promise;

    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    pages.push({
      pageNumber: p,
      dataUrl,
      width: canvas.width,
      height: canvas.height,
    });
  }

  return { pages, totalPages };
}

/**
 * Reads an uploaded image file and resizes/compresses it cleanly for storage inside Exam JSON.
 */
export function readImageFileAsCompressedDataUrl(
  file: File,
  maxWidth = 1100,
  quality = 0.9
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const rawUrl = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
        const outW = Math.max(1, Math.round(img.naturalWidth * scale));
        const outH = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, 0, 0, outW, outH);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('Không thể đọc ảnh đã chọn.'));
      img.src = rawUrl;
    };
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh từ máy tính.'));
    reader.readAsDataURL(file);
  });
}
