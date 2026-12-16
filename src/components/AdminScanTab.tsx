import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crop,
  FileUp,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { Exam, ExamPart, ExamQuestion, NormalizedBox2D, PartType } from '../types/exam';
import { scanPaperExamWithGemini } from '../services/portalApi';
import {
  autoCropExamVisualsFromPages,
  cropRegionFromImage,
  loadImageElement,
  normalizeBox2D,
} from '../utils/imageCrop';
import { renderPdfFileToPageImages } from '../utils/pdfToImages';
import {
  generateSamplePaperExamPng,
  generateSamplePart7PaperPng,
} from '../utils/samplePaperSheet';

interface AdminScanTabProps {
  onPublishExam: (exam: Exam) => Promise<void>;
  onOpenInBuilder?: (exam: Exam) => void;
}

type CropTarget =
  | { kind: 'question'; partIdx: number; qIdx: number; label: string }
  | { kind: 'story_replace'; partIdx: number; imgIdx: number; label: string }
  | { kind: 'story_add'; partIdx: number; label: string };

const PART_TYPE_LABELS: Record<PartType, string> = {
  mcq_card_split: 'Reading Part 1 · Notice/Message Card + MCQ',
  split_mcq: 'Reading Part 2/3 · Passage + MCQ',
  split_cloze_mcq: 'Reading Part 4 · MC Cloze [gap]',
  cloze_open: 'Reading Part 5 · Open Cloze (1 word)',
  writing: 'Writing Part 6 · Email/Note (>=25 words)',
  writing_pictures: 'Writing Part 7 · Story Pictures (>=35 words)',
  listening_mcq: 'Listening · Multiple Choice',
  listening_form: 'Listening · Form Completion',
  free_form: 'Free-Form · Tự thiết kế kéo thả',
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không thể đọc tệp từ máy tính.'));
    reader.readAsDataURL(file);
  });
}

export const AdminScanTab: React.FC<AdminScanTabProps> = ({
  onPublishExam,
  onOpenInBuilder,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const overlayWrapRef = useRef<HTMLDivElement>(null);
  const loadedPageImgsRef = useRef<Map<number, HTMLImageElement>>(new Map());
  const lastScanArgsRef = useRef<{
    payloadDataUrl: string;
    payloadMimeType: string;
    name: string;
    cropPageUrls: string[];
    initialPageIndex: number;
  } | null>(null);

  const [stage, setStage] = useState<'idle' | 'pdf_select' | 'scanning' | 'review'>('idle');
  const [pageImages, setPageImages] = useState<string[]>([]);
  const [activePageIdx, setActivePageIdx] = useState<number>(0);
  const [rawPdfDataUrl, setRawPdfDataUrl] = useState<string>('');
  const [pdfTotalPages, setPdfTotalPages] = useState<number>(0);
  const [fileName, setFileName] = useState<string>('');
  const [zoomLevel, setZoomLevel] = useState<number>(100);
  const [scanStatusNote, setScanStatusNote] = useState<string>('');

  const [draftExam, setDraftExam] = useState<Exam | null>(null);
  const [overallConfidence, setOverallConfidence] = useState<number>(0);
  const [removedInstructions, setRemovedInstructions] = useState<string[]>([]);
  const [autoCroppedCount, setAutoCroppedCount] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isPublishing, setIsPublishing] = useState<boolean>(false);

  // Interactive manual drag-to-recrop state on the left source image
  const [cropTarget, setCropTarget] = useState<CropTarget | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  const activePreviewUrl = pageImages[activePageIdx] || '';
  const isImageUpload = pageImages.length > 0;

  const runGeminiScan = async (
    payloadDataUrl: string,
    payloadMimeType: string,
    name: string,
    cropPageUrls: string[],
    initialPageIndex = 0
  ) => {
    lastScanArgsRef.current = {
      payloadDataUrl,
      payloadMimeType,
      name,
      cropPageUrls,
      initialPageIndex,
    };
    setErrorMsg('');
    setFileName(name);
    setZoomLevel(100);
    setPageImages(cropPageUrls);
    setActivePageIdx(initialPageIndex);
    loadedPageImgsRef.current.clear();
    setCropTarget(null);
    setAutoCroppedCount(0);
    setStage('scanning');

    try {
      const result = await scanPaperExamWithGemini({
        base64Data: payloadDataUrl,
        mimeType: payloadMimeType,
        fileName: name,
      });

      let finalExam = result.exam;
      let croppedCount = 0;

      if (cropPageUrls.length > 0) {
        try {
          const cropped = await autoCropExamVisualsFromPages(result.exam, cropPageUrls);
          finalExam = cropped.exam;
          croppedCount = cropped.croppedCount;
        } catch {
          // Allow manual drag-crop even if automatic crop fails
        }
      }

      setDraftExam(finalExam);
      setOverallConfidence(result.overallConfidence);
      setRemovedInstructions(result.removedPaperInstructions || []);
      setAutoCroppedCount(croppedCount);
      setStage('review');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi không xác định khi quét tài liệu.';
      setErrorMsg(msg);
      setStage('idle');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setErrorMsg('');

    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

    try {
      if (isPdf) {
        setFileName(file.name);
        setScanStatusNote('Đang chuyển đổi các trang PDF sang ảnh độ nét cao để hỗ trợ cắt ảnh...');
        setStage('scanning');
        const [pdfDataUrl, rendered] = await Promise.all([
          readFileAsDataUrl(file),
          renderPdfFileToPageImages(file, { maxPages: 20, scale: 1.85 }),
        ]);
        const urls = rendered.pages.map((p) => p.dataUrl);
        setScanStatusNote('');
        setRawPdfDataUrl(pdfDataUrl);
        setPdfTotalPages(rendered.totalPages);
        setPageImages(urls);
        setActivePageIdx(0);

        if (urls.length === 1) {
          // Single-page PDF: scan the rendered crisp image directly for instant 100% auto-crop!
          await runGeminiScan(urls[0], 'image/jpeg', file.name, urls, 0);
        } else {
          // Multi-page PDF: let Admin pick a single page (fastest + sharpest auto-crop) or full PDF
          setStage('pdf_select');
        }
      } else {
        const dataUrl = await readFileAsDataUrl(file);
        setRawPdfDataUrl('');
        setPdfTotalPages(1);
        await runGeminiScan(dataUrl, file.type || 'image/png', file.name, [dataUrl], 0);
      }
    } catch (err: unknown) {
      setScanStatusNote('');
      const msg = err instanceof Error ? err.message : 'Không thể đọc tệp từ máy tính.';
      setErrorMsg(msg);
      setStage('idle');
    }
  };

  const handleScanSamplePart1 = async () => {
    try {
      const sampleDataUrl = generateSamplePaperExamPng();
      setRawPdfDataUrl('');
      setPdfTotalPages(1);
      await runGeminiScan(
        sampleDataUrl,
        'image/png',
        'Sample-Part1-Notices.png',
        [sampleDataUrl],
        0
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Không thể tạo trang đề giấy mẫu Part 1.';
      setErrorMsg(msg);
      setStage('idle');
    }
  };

  const handleScanSamplePart7 = async () => {
    try {
      const sampleDataUrl = generateSamplePart7PaperPng();
      setRawPdfDataUrl('');
      setPdfTotalPages(1);
      await runGeminiScan(
        sampleDataUrl,
        'image/png',
        'Sample-Part7-3Pictures.png',
        [sampleDataUrl],
        0
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Không thể tạo trang đề giấy mẫu Part 7.';
      setErrorMsg(msg);
      setStage('idle');
    }
  };

  const updatePart = (partIdx: number, patch: Partial<ExamPart>) => {
    setDraftExam((prev) => {
      if (!prev) return prev;
      const nextParts = prev.parts.map((p, idx) => (idx === partIdx ? { ...p, ...patch } : p));
      return { ...prev, parts: nextParts };
    });
  };

  const updateQuestion = (partIdx: number, qIdx: number, patch: Partial<ExamQuestion>) => {
    setDraftExam((prev) => {
      if (!prev) return prev;
      const nextParts = prev.parts.map((p, idx) => {
        if (idx !== partIdx) return p;
        const nextQs = p.questions.map((q, i) => (i === qIdx ? { ...q, ...patch } : q));
        return { ...p, questions: nextQs };
      });
      return { ...prev, parts: nextParts };
    });
  };

  const addQuestionToPart = (partIdx: number) => {
    setDraftExam((prev) => {
      if (!prev) return prev;
      const nextParts = prev.parts.map((p, idx) => {
        if (idx !== partIdx) return p;
        const nextNum =
          p.questions.length > 0 ? Math.max(...p.questions.map((q) => q.number)) + 1 : 1;
        const newQ: ExamQuestion = {
          id: `scan-manual-${Date.now()}`,
          number: nextNum,
          prompt: '',
          options: p.type.includes('mcq')
            ? [
                { key: 'A', text: '' },
                { key: 'B', text: '' },
                { key: 'C', text: '' },
              ]
            : undefined,
          correct: p.type.includes('mcq') ? 'A' : undefined,
          correctList: p.type === 'cloze_open' || p.type === 'listening_form' ? [''] : undefined,
          minWords: p.type === 'writing' ? 25 : p.type === 'writing_pictures' ? 35 : undefined,
          confidence: 1,
        };
        return { ...p, questions: [...p.questions, newQ] };
      });
      return { ...prev, parts: nextParts };
    });
  };

  const removeQuestionFromPart = (partIdx: number, qIdx: number) => {
    setDraftExam((prev) => {
      if (!prev) return prev;
      const nextParts = prev.parts.map((p, idx) => {
        if (idx !== partIdx) return p;
        return { ...p, questions: p.questions.filter((_, i) => i !== qIdx) };
      });
      return { ...prev, parts: nextParts };
    });
  };

  const removeStoryImage = (partIdx: number, imgIdx: number) => {
    setDraftExam((prev) => {
      if (!prev) return prev;
      const nextParts = prev.parts.map((p, idx) => {
        if (idx !== partIdx) return p;
        const nextImages = (p.storyImages || []).filter((_, i) => i !== imgIdx);
        const nextBoxes = (p.storyPictureBoxes || []).filter((_, i) => i !== imgIdx);
        return {
          ...p,
          storyImages: nextImages.length > 0 ? nextImages : undefined,
          storyPictureBoxes: nextBoxes.length > 0 ? nextBoxes : undefined,
        };
      });
      return { ...prev, parts: nextParts };
    });
  };

  // Interactive mouse drag-to-crop on the original uploaded exam image
  const getNormalizedCoords = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = overlayWrapRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1000, Math.round(((e.clientX - rect.left) / rect.width) * 1000)));
    const y = Math.max(0, Math.min(1000, Math.round(((e.clientY - rect.top) / rect.height) * 1000)));
    return { x, y };
  };

  const handleOverlayMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!cropTarget || !isImageUpload) return;
    e.preventDefault();
    const coords = getNormalizedCoords(e);
    if (!coords) return;
    setDragStart(coords);
    setDragCurrent(coords);
  };

  const handleOverlayMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragStart || !cropTarget) return;
    const coords = getNormalizedCoords(e);
    if (coords) setDragCurrent(coords);
  };

  const finalizeManualCrop = async () => {
    if (!dragStart || !dragCurrent || !cropTarget) {
      setDragStart(null);
      setDragCurrent(null);
      return;
    }

    const box = normalizeBox2D([
      Math.min(dragStart.y, dragCurrent.y),
      Math.min(dragStart.x, dragCurrent.x),
      Math.max(dragStart.y, dragCurrent.y),
      Math.max(dragStart.x, dragCurrent.x),
    ]);

    setDragStart(null);
    setDragCurrent(null);

    if (!box) return;

    try {
      let img = loadedPageImgsRef.current.get(activePageIdx);
      if (!img) {
        img = await loadImageElement(activePreviewUrl);
        loadedPageImgsRef.current.set(activePageIdx, img);
      }
      const croppedUrl = cropRegionFromImage(img, box, 4);
      if (!croppedUrl) return;
      const currentPageNum = activePageIdx + 1;

      if (cropTarget.kind === 'question') {
        updateQuestion(cropTarget.partIdx, cropTarget.qIdx, {
          visualBox: box,
          visualPage: currentPageNum,
          cardImageDataUrl: croppedUrl,
        });
      } else if (cropTarget.kind === 'story_replace') {
        setDraftExam((prev) => {
          if (!prev) return prev;
          const nextParts = prev.parts.map((p, idx) => {
            if (idx !== cropTarget.partIdx) return p;
            const nextImgs = [...(p.storyImages || [])];
            const nextBoxes = [...(p.storyPictureBoxes || [])];
            const nextPages = [...(p.storyPicturePages || [])];
            nextImgs[cropTarget.imgIdx] = croppedUrl;
            nextBoxes[cropTarget.imgIdx] = box;
            nextPages[cropTarget.imgIdx] = currentPageNum;
            return {
              ...p,
              storyImages: nextImgs,
              storyPictureBoxes: nextBoxes,
              storyPicturePages: nextPages,
            };
          });
          return { ...prev, parts: nextParts };
        });
      } else if (cropTarget.kind === 'story_add') {
        setDraftExam((prev) => {
          if (!prev) return prev;
          const nextParts = prev.parts.map((p, idx) => {
            if (idx !== cropTarget.partIdx) return p;
            return {
              ...p,
              storyImages: [...(p.storyImages || []), croppedUrl],
              storyPictureBoxes: [...(p.storyPictureBoxes || []), box],
              storyPicturePages: [...(p.storyPicturePages || []), currentPageNum],
            };
          });
          return { ...prev, parts: nextParts };
        });
      }
      setCropTarget(null);
    } catch {
      setErrorMsg('Không thể cắt vùng ảnh vừa chọn. Vui lòng thử lại.');
    }
  };

  const handlePublish = async () => {
    if (!draftExam) return;
    if (!draftExam.title.trim()) {
      setErrorMsg('Vui lòng nhập tiêu đề đề thi trước khi xuất bản.');
      return;
    }
    setErrorMsg('');
    setIsPublishing(true);
    try {
      await onPublishExam({
        ...draftExam,
        status: 'draft',
        source: 'scanned',
        overallConfidence,
      });
      setStage('idle');
      setDraftExam(null);
      setPageImages([]);
      setRawPdfDataUrl('');
      setCropTarget(null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể lưu bản nháp đề thi.');
    } finally {
      setIsPublishing(false);
    }
  };

  const confidencePct = Math.round(overallConfidence * 100);
  const confidenceTone =
    confidencePct >= 85
      ? 'text-emerald-700'
      : confidencePct >= 65
        ? 'text-amber-700'
        : 'text-rose-700';

  // Collect bounding boxes belonging to the currently displayed page
  const activePageNum = activePageIdx + 1;
  const overlayBoxes: Array<{ id: string; label: string; box: NormalizedBox2D; color: string }> = [];
  if (draftExam) {
    draftExam.parts.forEach((part, pIdx) => {
      part.storyPictureBoxes?.forEach((box, idx) => {
        const boxPage = part.storyPicturePages?.[idx] ?? 1;
        if (pageImages.length === 1 || boxPage === activePageNum) {
          overlayBoxes.push({
            id: `story-${pIdx}-${idx}`,
            label: `Pic ${idx + 1}`,
            box,
            color: '#0D9488',
          });
        }
      });
      part.questions.forEach((q) => {
        if (q.visualBox) {
          const qPage = q.visualPage ?? 1;
          if (pageImages.length === 1 || qPage === activePageNum) {
            overlayBoxes.push({
              id: `q-${q.id}`,
              label: `Q${q.number}`,
              box: q.visualBox,
              color: '#4338CA',
            });
          }
        }
      });
    });
  }

  const liveDragBox: NormalizedBox2D | null =
    dragStart && dragCurrent
      ? [
          Math.min(dragStart.y, dragCurrent.y),
          Math.min(dragStart.x, dragCurrent.x),
          Math.max(dragStart.y, dragCurrent.y),
          Math.max(dragStart.x, dragCurrent.x),
        ]
      : null;

  if (stage === 'idle') {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        {errorMsg && (
          <div
            role="alert"
            className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex flex-wrap items-start justify-between gap-3 text-sm text-rose-800"
          >
            <div className="flex items-start gap-3 flex-1 min-w-[240px]">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <div className="font-bold">Quá trình quét gặp sự cố</div>
                <p className="mt-0.5 leading-relaxed">{errorMsg}</p>
              </div>
            </div>
            {lastScanArgsRef.current && (
              <button
                type="button"
                onClick={() => {
                  const args = lastScanArgsRef.current;
                  if (!args) return;
                  runGeminiScan(
                    args.payloadDataUrl,
                    args.payloadMimeType,
                    args.name,
                    args.cropPageUrls,
                    args.initialPageIndex
                  );
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-display font-bold transition whitespace-nowrap cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Thử quét lại ngay
              </button>
            )}
          </div>
        )}

        <div className="bg-white border-2 border-dashed border-indigo-300 rounded-2xl p-10 text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-[#4338CA] flex items-center justify-center mx-auto">
            <FileUp className="w-7 h-7" aria-hidden="true" />
          </div>

          <div className="space-y-1.5">
            <h2 className="font-display text-xl font-extrabold text-[#14213D]">
              Scan đề thi giấy &amp; Tự động nhận diện ảnh minh họa
            </h2>
            <p className="text-sm text-slate-600 max-w-xl mx-auto leading-relaxed">
              Tải lên ảnh chụp trang đề thi giấy (PNG, JPG, WEBP) hoặc PDF. Hệ thống sẽ quét từng
              phần thi, lọc chỉ dẫn thi giấy và{' '}
              <strong className="text-[#14213D]">
                tự động phát hiện xem phần nào có hình ảnh, biển báo, biểu đồ hay tranh minh họa
              </strong>{' '}
              để cắt và đưa vào đề thi online.
            </p>
          </div>

          <div className="pt-2 flex flex-col items-center gap-3">
            <input
              ref={fileInputRef}
              id="admin-scan-upload"
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 bg-[#4338CA] hover:bg-[#3730A3] text-white font-display font-bold text-sm px-6 py-3 rounded-lg transition cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              Chọn tệp Ảnh trang đề (PNG/JPG) hoặc PDF
            </button>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleScanSamplePart1}
                className="inline-flex items-center gap-1.5 bg-white hover:bg-slate-50 border border-[#D5DDE7] text-[#14213D] font-display font-bold text-xs px-4 py-2.5 rounded-lg transition cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#4338CA]" aria-hidden="true" />
                Quét thử mẫu đề biển báo
              </button>
              <button
                type="button"
                onClick={handleScanSamplePart7}
                className="inline-flex items-center gap-1.5 bg-white hover:bg-slate-50 border border-[#D5DDE7] text-[#14213D] font-display font-bold text-xs px-4 py-2.5 rounded-lg transition cursor-pointer whitespace-nowrap"
              >
                <Crop className="w-3.5 h-3.5 text-[#0D9488]" aria-hidden="true" />
                Quét thử mẫu đề tranh minh họa
              </button>
            </div>
          </div>

          <div className="text-xs text-slate-500 flex flex-wrap items-center justify-center gap-2 pt-2">
            <span>Tự động cắt ảnh gốc bằng AI Bounding Box</span>
            <span aria-hidden="true">·</span>
            <span>Kéo chuột chỉnh lại vùng cắt thủ công</span>
            <span aria-hidden="true">·</span>
            <span>Lọc chỉ dẫn thi giấy</span>
          </div>
        </div>
      </div>
    );
  }

  if (stage === 'pdf_select') {
    return (
      <div className="space-y-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-base font-extrabold text-[#14213D]">
              Đã tải PDF: {fileName} ({pageImages.length}
              {pdfTotalPages > pageImages.length ? ` / ${pdfTotalPages}` : ''} trang)
            </h2>
            <p className="text-xs text-slate-600">
              Chọn 1 trang cụ thể để quét và tự nhận diện hình ảnh với độ chính xác cao nhất, hoặc
              quét toàn bộ PDF.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setStage('idle');
                setPageImages([]);
                setRawPdfDataUrl('');
              }}
              className="px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-display font-bold text-slate-700 cursor-pointer"
            >
              Chọn file khác
            </button>
            <button
              type="button"
              onClick={() =>
                runGeminiScan(
                  pageImages[activePageIdx],
                  'image/jpeg',
                  `${fileName} (Trang ${activePageIdx + 1})`,
                  [pageImages[activePageIdx]],
                  0
                )
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4338CA] hover:bg-[#3730A3] text-white text-xs font-display font-bold cursor-pointer"
            >
              <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
              Quét &amp; Cắt ảnh Trang {activePageIdx + 1} (Khuyên dùng)
            </button>
            <button
              type="button"
              onClick={() =>
                runGeminiScan(rawPdfDataUrl, 'application/pdf', fileName, pageImages, 0)
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-display font-bold cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              Quét toàn bộ PDF ({pageImages.length} trang)
            </button>
          </div>
        </div>

        <div className="grid lg:grid-cols-12 gap-5 items-start">
          {/* Thumbnail Grid */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="text-xs font-display font-bold text-[#14213D]">
              Chọn trang cần xem / quét
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[65vh] overflow-auto pr-1">
              {pageImages.map((url, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActivePageIdx(idx)}
                  className={`rounded-lg border-2 p-1.5 text-left transition cursor-pointer ${
                    idx === activePageIdx
                      ? 'border-[#4338CA] bg-indigo-50/60 shadow-xs'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <img
                    src={url}
                    alt={`Trang ${idx + 1}`}
                    className="w-full h-32 object-contain bg-slate-50 rounded"
                  />
                  <div className="mt-1.5 text-center text-[11px] font-mono font-bold text-slate-700">
                    Trang {idx + 1}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Large Preview of Selected PDF Page */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-display font-bold text-[#14213D]">
              <span>Xem trước Trang {activePageIdx + 1}</span>
              <span className="font-mono text-slate-500">
                {activePageIdx + 1} / {pageImages.length}
              </span>
            </div>
            <div className="p-4 bg-slate-100 max-h-[68vh] overflow-auto flex justify-center">
              <img
                src={activePreviewUrl}
                alt={`Xem trước trang ${activePageIdx + 1}`}
                className="max-w-full h-auto rounded border border-slate-300 shadow-sm bg-white"
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (stage === 'scanning') {
    return (
      <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-4">
        <Loader2 className="w-10 h-10 text-[#4338CA] animate-spin mx-auto" aria-hidden="true" />
        <div className="space-y-1">
          <h2 className="font-display text-lg font-extrabold text-[#14213D]">
            {scanStatusNote || 'Đang phân tích đề & tự động cắt vùng ảnh minh họa...'}
          </h2>
          <p className="text-sm text-slate-600">
            Gemini Vision đang bóc tách cấu trúc câu hỏi, kiểm tra từng phần thi xem có hình ảnh
            minh họa cần cắt hay không và chuyển đổi chỉ dẫn giấy sang chuẩn Digital cho{' '}
            <strong className="text-slate-900">{fileName}</strong>.
          </p>
        </div>
      </div>
    );
  }

  // Review stage: 2-column side-by-side comparison (Original + Live Crop Overlay Left — Editable Draft Right)
  return (
    <div className="space-y-5">
      {errorMsg && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 text-sm text-rose-800 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Review Action Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <Sparkles className="w-4 h-4 text-[#4338CA]" aria-hidden="true" />
            <span className="font-display font-bold text-[#14213D]">
              Đối chiếu &amp; Hiệu chỉnh sau Scan
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{fileName}</span>
            <span aria-hidden="true">·</span>
            <span className={`font-mono tabular-nums font-bold ${confidenceTone}`}>
              Confidence: {confidencePct}%
            </span>
            {autoCroppedCount > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-semibold text-teal-700">
                  <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
                  Đã tự cắt {autoCroppedCount} ảnh gốc
                </span>
              </>
            ) : (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700 font-semibold">
                  Bấm &ldquo;Cắt ảnh từ đề gốc&rdquo; ở câu hỏi để kéo chọn vùng ảnh thủ công
                </span>
              </>
            )}
          </div>
          {removedInstructions.length > 0 && (
            <div className="text-xs text-emerald-700 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                Đã tự động lọc chỉ dẫn thi giấy:{' '}
                <span className="font-mono">{removedInstructions.join(' | ')}</span>
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setStage('idle');
              setDraftExam(null);
              setPageImages([]);
              setRawPdfDataUrl('');
              setCropTarget(null);
            }}
            className="px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-display font-bold text-slate-700 cursor-pointer whitespace-nowrap"
          >
            Hủy &amp; Quét lại
          </button>
          {onOpenInBuilder && draftExam && (
            <button
              type="button"
              onClick={() =>
                onOpenInBuilder({
                  ...draftExam,
                  status: 'draft',
                  source: 'scanned',
                  overallConfidence,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-[#4338CA] text-xs font-display font-bold transition cursor-pointer whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
              Mở trình soạn để duyệt &amp; phát hành
            </button>
          )}
          <button
            type="button"
            disabled={isPublishing}
            onClick={handlePublish}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white text-xs font-display font-bold transition cursor-pointer whitespace-nowrap"
          >
            {isPublishing && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            Lưu bản nháp vào kho đề
          </button>
        </div>
      </div>

      {/* 2-Column Side-by-Side Comparison */}
      <div className="grid lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Original Scanned Paper Document with Bounding-Box Overlays & Drag-to-Recrop */}
        <section
          aria-label="Tài liệu đề giấy gốc và vùng cắt ảnh"
          className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden lg:sticky lg:top-4"
        >
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-display font-bold text-[#14213D] truncate">
                Ảnh đề gốc {overlayBoxes.length > 0 ? `(${overlayBoxes.length} vùng cắt)` : ''}
              </span>
              {pageImages.length > 1 && (
                <div className="flex items-center gap-1 bg-white border border-slate-300 rounded px-1 py-0.5 text-[11px] font-mono">
                  <button
                    type="button"
                    disabled={activePageIdx === 0}
                    onClick={() => setActivePageIdx((i) => Math.max(0, i - 1))}
                    aria-label="Trang trước"
                    className="p-0.5 disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <span className="px-1">
                    Tr.{activePageIdx + 1}/{pageImages.length}
                  </span>
                  <button
                    type="button"
                    disabled={activePageIdx >= pageImages.length - 1}
                    onClick={() => setActivePageIdx((i) => Math.min(pageImages.length - 1, i + 1))}
                    aria-label="Trang sau"
                    className="p-0.5 disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
            {isImageUpload && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.max(60, z - 20))}
                  aria-label="Thu nhỏ ảnh gốc"
                  className="p-1 rounded border border-slate-300 bg-white hover:bg-slate-100 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <span className="text-xs font-mono tabular-nums w-10 text-center">
                  {zoomLevel}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.min(200, z + 20))}
                  aria-label="Phóng to ảnh gốc"
                  className="p-1 rounded border border-slate-300 bg-white hover:bg-slate-100 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          {/* Active Drag-to-Recrop Instruction Banner */}
          {cropTarget && (
            <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-xs text-amber-950">
              <div className="flex items-center gap-1.5 font-semibold">
                <Crop className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                <span>
                  Kéo chuột trên ảnh bên dưới để khoanh vùng mới cho{' '}
                  <strong>{cropTarget.label}</strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCropTarget(null);
                  setDragStart(null);
                  setDragCurrent(null);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-amber-300 text-amber-900 font-bold cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" aria-hidden="true" />
                Hủy
              </button>
            </div>
          )}

          <div className="p-4 max-h-[72vh] overflow-auto bg-slate-100 flex items-start justify-center">
            <div
              ref={overlayWrapRef}
              onMouseDown={handleOverlayMouseDown}
              onMouseMove={handleOverlayMouseMove}
              onMouseUp={finalizeManualCrop}
              style={{ width: `${zoomLevel}%` }}
              className={`relative inline-block shrink-0 select-none ${
                cropTarget ? 'cursor-crosshair' : ''
              }`}
            >
              <img
                src={activePreviewUrl}
                alt={`Trang đề thi gốc ${fileName}`}
                draggable={false}
                className="w-full h-auto block rounded border border-slate-300 shadow-sm bg-white"
              />

                {/* AI-Detected Bounding Box Overlays */}
                {overlayBoxes.map((item) => {
                  const [ymin, xmin, ymax, xmax] = item.box;
                  return (
                    <div
                      key={item.id}
                      style={{
                        top: `${ymin / 10}%`,
                        left: `${xmin / 10}%`,
                        height: `${(ymax - ymin) / 10}%`,
                        width: `${(xmax - xmin) / 10}%`,
                        borderColor: item.color,
                      }}
                      className="absolute border-2 rounded-sm pointer-events-none bg-indigo-500/5"
                    >
                      <span
                        style={{ backgroundColor: item.color }}
                        className="absolute -top-5 left-0 px-1.5 py-0.5 rounded-t text-[10px] font-mono font-bold text-white leading-none shadow-sm"
                      >
                        {item.label}
                      </span>
                    </div>
                  );
                })}

                {/* Live Manual Crop Selection Box */}
                {liveDragBox && (
                  <div
                    style={{
                      top: `${liveDragBox[0] / 10}%`,
                      left: `${liveDragBox[1] / 10}%`,
                      height: `${(liveDragBox[2] - liveDragBox[0]) / 10}%`,
                      width: `${(liveDragBox[3] - liveDragBox[1]) / 10}%`,
                    }}
                    className="absolute border-2 border-dashed border-amber-500 bg-amber-300/25 pointer-events-none"
                  />
                )}
            </div>
          </div>
        </section>

        {/* Right Column: Editable Structured Exam Form with Cropped Visual Previews */}
        {draftExam && (
          <section
            aria-label="Biểu mẫu chỉnh sửa cấu trúc đề thi online"
            className="lg:col-span-7 space-y-5"
          >
            {/* Exam Metadata */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h3 className="font-display text-sm font-bold text-[#14213D]">
                Thông tin chung của đề thi
              </h3>
              <div className="grid sm:grid-cols-12 gap-3">
                <div className="sm:col-span-5 space-y-1">
                  <label
                    htmlFor="draft-title"
                    className="block text-xs font-semibold text-slate-600"
                  >
                    Tiêu đề đề thi
                  </label>
                  <input
                    id="draft-title"
                    type="text"
                    value={draftExam.title}
                    onChange={(e) => setDraftExam({ ...draftExam, title: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:border-[#4338CA]"
                  />
                </div>
                <div className="sm:col-span-4 space-y-1">
                  <label
                    htmlFor="draft-skill"
                    className="block text-xs font-semibold text-slate-600"
                  >
                    Kỹ năng
                  </label>
                  <select
                    id="draft-skill"
                    value={draftExam.skill}
                    onChange={(e) =>
                      setDraftExam({
                        ...draftExam,
                        skill: e.target.value as Exam['skill'],
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:border-[#4338CA] bg-white"
                  >
                    <option value="reading_writing">Reading &amp; Writing</option>
                    <option value="listening">Listening</option>
                  </select>
                </div>
                <div className="sm:col-span-3 space-y-1">
                  <label
                    htmlFor="draft-duration"
                    className="block text-xs font-semibold text-slate-600"
                  >
                    Thời lượng (phút)
                  </label>
                  <input
                    id="draft-duration"
                    type="number"
                    min={5}
                    max={180}
                    value={draftExam.durationMinutes}
                    onChange={(e) =>
                      setDraftExam({
                        ...draftExam,
                        durationMinutes: Math.max(5, Number(e.target.value) || 30),
                      })
                    }
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg outline-none focus:border-[#4338CA]"
                  />
                </div>
              </div>
            </div>

            {/* Parts Editor */}
            {draftExam.parts.map((part, pIdx) => {
              const partConf = Math.round((part.confidence ?? overallConfidence) * 100);
              return (
                <div
                  key={`${part.partNumber}-${pIdx}`}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div className="space-y-0.5">
                      <h4 className="font-display font-bold text-sm text-[#14213D]">
                        Part {part.partNumber} ·{' '}
                        <span className="font-mono text-xs text-[#4338CA]">{part.rubricCode}</span>
                      </h4>
                      <div className="text-xs text-slate-500 font-mono tabular-nums">
                        Độ tin cậy Part: {partConf}% · {part.questions.length} câu hỏi
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {isImageUpload &&
                        part.type !== 'writing_pictures' &&
                        (!part.storyImages || part.storyImages.length === 0) && (
                          <button
                            type="button"
                            onClick={() =>
                              setCropTarget({
                                kind: 'story_add',
                                partIdx: pIdx,
                                label: `Thêm ảnh minh họa cho Part ${part.partNumber}`,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-teal-300 bg-teal-50/70 hover:bg-teal-100 text-teal-900 text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            <Crop className="w-3.5 h-3.5" aria-hidden="true" />
                            + Cắt ảnh cho Part {part.partNumber}
                          </button>
                        )}
                      <select
                        aria-label={`Dạng bài cho Part ${part.partNumber}`}
                        value={part.type}
                        onChange={(e) => updatePart(pIdx, { type: e.target.value as PartType })}
                        className="text-xs font-semibold border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-700"
                      >
                        {Object.entries(PART_TYPE_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-600">Tên Part</label>
                      <input
                        type="text"
                        value={part.title}
                        onChange={(e) => updatePart(pIdx, { title: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-600">
                        Chỉ dẫn thi máy (đã lọc câu thi giấy)
                      </label>
                      <input
                        type="text"
                        value={part.instruction}
                        onChange={(e) => updatePart(pIdx, { instruction: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>

                  {part.originalPaperInstruction && (
                    <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-600">
                      <span className="font-semibold text-slate-700">Chỉ dẫn gốc trên giấy: </span>
                      <span className="line-through opacity-75">
                        {part.originalPaperInstruction}
                      </span>
                    </div>
                  )}

                  {/* Part-Level Cropped Visuals Gallery (any Part with detected or manually cropped images) */}
                  {(part.type === 'writing_pictures' ||
                    (part.storyImages && part.storyImages.length > 0)) && (
                    <div className="bg-teal-50/60 border border-teal-200 rounded-xl p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-display font-bold text-teal-900">
                          <ImageIcon className="w-4 h-4 text-teal-700" aria-hidden="true" />
                          <span>
                            Ảnh minh họa Part {part.partNumber} đã cắt từ đề gốc (
                            {part.storyImages?.length || 0} ảnh)
                          </span>
                        </div>
                        {isImageUpload && (
                          <button
                            type="button"
                            onClick={() =>
                              setCropTarget({
                                kind: 'story_add',
                                partIdx: pIdx,
                                label: `Thêm ảnh minh họa cho Part ${part.partNumber}`,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-teal-300 hover:bg-teal-100 text-teal-900 text-xs font-semibold cursor-pointer"
                          >
                            <Crop className="w-3.5 h-3.5" aria-hidden="true" />
                            + Cắt thêm ảnh từ đề gốc
                          </button>
                        )}
                      </div>

                      {part.storyImages && part.storyImages.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          {part.storyImages.map((imgUrl, imgIdx) => (
                            <div
                              key={imgIdx}
                              className="bg-white border border-slate-200 rounded-lg p-2 space-y-2"
                            >
                              <img
                                src={imgUrl}
                                alt={`Ảnh cắt Part ${part.partNumber} hình ${imgIdx + 1}`}
                                className="w-full h-28 object-contain rounded bg-slate-50 border border-slate-100"
                              />
                              <div className="flex items-center justify-between gap-1 text-[11px]">
                                <span className="font-mono font-bold text-slate-600">
                                  Pic {imgIdx + 1}
                                </span>
                                <div className="flex items-center gap-1">
                                  {isImageUpload && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCropTarget({
                                          kind: 'story_replace',
                                          partIdx: pIdx,
                                          imgIdx,
                                          label: `Part ${part.partNumber} · Pic ${imgIdx + 1}`,
                                        })
                                      }
                                      className="px-1.5 py-0.5 rounded border border-slate-300 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                                    >
                                      Cắt lại
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => removeStoryImage(pIdx, imgIdx)}
                                    aria-label={`Xóa ảnh cắt hình ${imgIdx + 1}`}
                                    className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-teal-800">
                          Chưa có ảnh cắt cho Part {part.partNumber}. Nhấn &ldquo;+ Cắt thêm ảnh từ
                          đề gốc&rdquo; và kéo chuột trên trang đề bên trái nếu phần này có hình ảnh.
                        </p>
                      )}
                    </div>
                  )}

                  {(part.passageTemplate !== undefined || part.passageBlocks) && (
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-600">
                        Nội dung đoạn văn / Passage (dùng {`{{gap:N}}`} cho chỗ trống)
                      </label>
                      <textarea
                        rows={4}
                        value={
                          part.passageTemplate ??
                          part.passageBlocks?.map((b) => b.paragraphs.join('\n\n')).join('\n\n') ??
                          ''
                        }
                        onChange={(e) =>
                          updatePart(pIdx, {
                            passageTemplate: e.target.value,
                            passageBlocks: undefined,
                          })
                        }
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                  )}

                  {/* Questions List */}
                  <div className="space-y-3 pt-1">
                    {part.questions.map((q, qIdx) => {
                      const qConf = Math.round(
                        (q.confidence ?? part.confidence ?? overallConfidence) * 100
                      );
                      return (
                        <div
                          key={q.id}
                          className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                              <span className="font-mono">Q{q.number}</span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span
                                className={`font-mono tabular-nums ${
                                  qConf >= 85
                                    ? 'text-emerald-700'
                                    : qConf >= 65
                                      ? 'text-amber-700'
                                      : 'text-rose-700'
                                }`}
                              >
                                Tin cậy {qConf}%
                              </span>
                              {q.cardImageDataUrl && (
                                <span className="inline-flex items-center gap-1 text-[11px] text-teal-700 font-semibold">
                                  <Scissors className="w-3 h-3" aria-hidden="true" />
                                  Đã gắn ảnh cắt gốc
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              {isImageUpload && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCropTarget({
                                      kind: 'question',
                                      partIdx: pIdx,
                                      qIdx,
                                      label: `Câu ${q.number}`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-white hover:bg-indigo-50 text-[#4338CA] text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                                >
                                  <Crop className="w-3 h-3" aria-hidden="true" />
                                  {q.cardImageDataUrl ? 'Cắt lại ảnh' : 'Cắt ảnh từ đề gốc'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => removeQuestionFromPart(pIdx, qIdx)}
                                aria-label={`Xóa câu ${q.number}`}
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </div>

                          {/* Cropped Visual Stimulus Preview (Notice / Sign / Illustration) */}
                          {q.cardImageDataUrl && (
                            <div className="bg-white border border-indigo-200 rounded-lg p-2.5 space-y-2">
                              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                                <span className="font-semibold text-[#14213D]">
                                  Ảnh đề bài cắt trực tiếp từ trang giấy (hiển thị nguyên gốc cho
                                  thí sinh)
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateQuestion(pIdx, qIdx, {
                                      cardImageDataUrl: undefined,
                                      visualBox: undefined,
                                    })
                                  }
                                  className="text-rose-600 hover:underline font-semibold cursor-pointer whitespace-nowrap"
                                >
                                  Bỏ ảnh (dùng chữ)
                                </button>
                              </div>
                              <img
                                src={q.cardImageDataUrl}
                                alt={`Ảnh cắt gốc của câu ${q.number}`}
                                className="max-h-48 w-auto rounded border border-slate-200 bg-white"
                              />
                            </div>
                          )}

                          {!q.cardImageDataUrl && q.cardBody !== undefined && (
                            <textarea
                              rows={3}
                              placeholder="Nội dung biển báo / tin nhắn (Card Body)"
                              value={q.cardBody}
                              onChange={(e) =>
                                updateQuestion(pIdx, qIdx, { cardBody: e.target.value })
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                            />
                          )}

                          <textarea
                            rows={part.type.includes('writing') ? 3 : 2}
                            placeholder="Câu hỏi / Đề bài (Prompt)"
                            value={q.prompt || ''}
                            onChange={(e) =>
                              updateQuestion(pIdx, qIdx, { prompt: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded"
                          />

                          {q.options && (
                            <div className="space-y-1.5">
                              {q.options.map((opt, optIdx) => (
                                <div key={opt.key} className="flex items-center gap-2">
                                  <input
                                    type="radio"
                                    name={`correct-${q.id}`}
                                    checked={q.correct === opt.key}
                                    onChange={() =>
                                      updateQuestion(pIdx, qIdx, { correct: opt.key })
                                    }
                                    aria-label={`Chọn đáp án đúng ${opt.key} cho câu ${q.number}`}
                                    className="accent-emerald-600"
                                  />
                                  <span className="text-xs font-mono font-bold text-slate-500 w-4">
                                    {opt.key}
                                  </span>
                                  <input
                                    type="text"
                                    value={opt.text}
                                    onChange={(e) => {
                                      const nextOpts = q.options!.map((o, i) =>
                                        i === optIdx ? { ...o, text: e.target.value } : o
                                      );
                                      updateQuestion(pIdx, qIdx, { options: nextOpts });
                                    }}
                                    className="flex-1 px-2.5 py-1 text-xs bg-white border border-slate-300 rounded"
                                  />
                                </div>
                              ))}
                            </div>
                          )}

                          {q.correctList && (
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-slate-600 shrink-0">
                                Đáp án chấp nhận (cách nhau bằng dấu phẩy):
                              </span>
                              <input
                                type="text"
                                value={q.correctList.join(', ')}
                                onChange={(e) =>
                                  updateQuestion(pIdx, qIdx, {
                                    correctList: e.target.value
                                      .split(',')
                                      .map((s) => s.trim())
                                      .filter(Boolean),
                                  })
                                }
                                className="flex-1 px-2.5 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() => addQuestionToPart(pIdx)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4338CA] hover:underline cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      Thêm câu hỏi vào Part {part.partNumber}
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </div>
    </div>
  );
};
