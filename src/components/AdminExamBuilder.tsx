import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Columns2,
  Crop,
  Download,
  Eye,
  FilePenLine,
  FilePlus2,
  FileText,
  GripVertical,
  Heading2,
  Image as ImageIcon,
  Layers,
  ListChecks,
  Loader2,
  PenTool,
  Plus,
  RotateCcw,
  Rows3,
  Save,
  Settings2,
  Sparkles,
  TextCursorInput,
  ToggleLeft,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type {
  ContrastTheme,
  Exam,
  ExamPart,
  ExamQuestion,
  ExamSkill,
  FreeFormBlockType,
  FreeFormLayout,
  FreeFormQuestionKind,
  NormalizedBox2D,
  PartType,
} from '../types/exam';
import {
  PART_TYPE_META,
  cloneExamForManualEdit,
  createBlankExam,
  createEmptyPartTemplate,
} from '../utils/examTemplates';
import {
  canPublishExam,
  findUnconfirmedAiQuestions,
  isWritingQuestion,
  resolveQuestionAnswerSource,
  sanitizePaperInstruction,
} from '../utils/examLogic';
import {
  duplicateQuestionInPart,
  renumberExamQuestions,
  validateExamForAuthoring,
} from '../utils/examValidation';
import {
  addBlockToFreeFormPart,
  adjustPartQuestionCount,
  createFreeFormPart,
  removeBlockFromFreeFormPart,
  reorderExamPartsAndSync,
  reorderFreeFormBlocksAndSync,
  reorderPartQuestionsAndSync,
} from '../utils/freeFormBuilder';
import { cropRegionFromImage, loadImageElement, normalizeBox2D } from '../utils/imageCrop';
import {
  readImageFileAsCompressedDataUrl,
  renderPdfFileToPageImages,
} from '../utils/pdfToImages';
import { resolvePartAudioUrl, MAX_AUDIO_FILE_SIZE_MB } from '../utils/audioHelper';
import { uploadAudioFileToServer } from '../services/portalApi';
import { AudioSourceEditor } from './AudioSourceEditor';
import { PartRenderer } from './PartRenderer';
import {
  BuilderCropTarget,
  DRAG_NEW_BLOCK_MIME,
  DragNewBlockPayload,
  LivePreviewCanvas,
} from './LivePreviewCanvas';
import { APP_BADGE } from '../config/brand';

interface AdminExamBuilderProps {
  initialExam: Exam | null;
  availableExams?: Exam[];
  onSaveExam: (exam: Exam) => Promise<void>;
  onCancel?: () => void;
}

type BuilderMode = 'visual' | 'preview';
type LeftRailTab = 'structure' | 'paper';

const DRAG_PART_MIME = 'application/x-portal-move-part';
const DRAG_OUTLINE_Q_MIME = 'application/x-portal-outline-q';

const PREVIEW_THEME_MAP: Record<ContrastTheme, string> = {
  default: 'portal-theme-default',
  inverted: 'portal-theme-inverted',
  'yellow-on-black': 'portal-theme-yellow-on-black',
};

const STANDARD_TEMPLATE_ITEMS = PART_TYPE_META.filter((m) => m.type !== 'free_form');

const FREEFORM_CONTENT_BLOCKS: Array<{
  blockType: FreeFormBlockType;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { blockType: 'passage', label: 'Đoạn văn', icon: FileText },
  { blockType: 'heading', label: 'Tiêu đề', icon: Heading2 },
  { blockType: 'image', label: 'Hình ảnh', icon: ImageIcon },
  { blockType: 'audio', label: 'Audio', icon: Volume2 },
];

const FREEFORM_QUESTION_BLOCKS: Array<{
  questionKind: FreeFormQuestionKind;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { questionKind: 'mcq', label: 'Trắc nghiệm', icon: ListChecks },
  { questionKind: 'true_false', label: 'Đúng / Sai', icon: ToggleLeft },
  { questionKind: 'short_answer', label: 'Điền từ', icon: TextCursorInput },
  { questionKind: 'essay', label: 'Tự luận', icon: PenTool },
];

export const AdminExamBuilder: React.FC<AdminExamBuilderProps> = ({
  initialExam,
  availableExams = [],
  onSaveExam,
}) => {
  const [draft, setDraft] = useState<Exam>(() => initialExam ?? createBlankExam('reading_writing'));
  const [builderMode, setBuilderMode] = useState<BuilderMode>('visual');
  const [leftRailTab, setLeftRailTab] = useState<LeftRailTab>('structure');
  const [showSettingsPanel, setShowSettingsPanel] = useState<boolean>(false);
  const [showAddPartMenu, setShowAddPartMenu] = useState<boolean>(false);

  const [activePartIdx, setActivePartIdx] = useState<number>(0);
  const [activeQIdx, setActiveQIdx] = useState<number>(0);
  const [expandedParts, setExpandedParts] = useState<Record<number, boolean>>({ 0: true });
  const [dragOverPartIdx, setDragOverPartIdx] = useState<number | null>(null);
  const [dragOverOutlineQ, setDragOverOutlineQ] = useState<{
    partIdx: number;
    qIdx: number;
  } | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusNotice, setStatusNotice] = useState('');

  // Listening TTS audition & Audio file upload state
  const [isAuditioningTts, setIsAuditioningTts] = useState(false);
  const [uploadingAudioKey, setUploadingAudioKey] = useState<string | null>(null);

  // Interactive Student Test Preview state
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, string>>({});
  const [previewFlagged, setPreviewFlagged] = useState<Record<string, boolean>>({});
  const [previewTheme, setPreviewTheme] = useState<ContrastTheme>('default');

  // Paper PDF / Image Reference Cropper
  const refUploadInputRef = useRef<HTMLInputElement>(null);
  const refOverlayRef = useRef<HTMLDivElement>(null);
  const loadedRefImgs = useRef<Map<number, HTMLImageElement>>(new Map());
  const [refPages, setRefPages] = useState<string[]>([]);
  const [refPageIdx, setRefPageIdx] = useState(0);
  const [refFileName, setRefFileName] = useState('');
  const [loadingRef, setLoadingRef] = useState(false);
  const [cropTarget, setCropTarget] = useState<BuilderCropTarget | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  const directImgInputRef = useRef<HTMLInputElement>(null);
  const [directUploadTarget, setDirectUploadTarget] = useState<BuilderCropTarget | null>(null);

  const stopTts = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsAuditioningTts(false);
  };

  useEffect(() => {
    return () => stopTts();
  }, []);

  useEffect(() => {
    if (initialExam) {
      setDraft(initialExam);
      setActivePartIdx(0);
      setActiveQIdx(0);
      setExpandedParts({ 0: true });
      setBuilderMode('visual');
      setShowSettingsPanel(false);
      setErrorMsg('');
      setStatusNotice('');
      stopTts();
    }
  }, [initialExam]);

  const safePartIdx = Math.min(activePartIdx, Math.max(0, draft.parts.length - 1));
  const activePart = draft.parts[safePartIdx];
  const safeQIdx = activePart
    ? Math.min(activeQIdx, Math.max(0, activePart.questions.length - 1))
    : 0;
  const activeQuestion = activePart?.questions[safeQIdx];

  const validationIssues = useMemo(() => validateExamForAuthoring(draft), [draft]);
  const errorIssues = useMemo(
    () => validationIssues.filter((i) => i.severity === 'error'),
    [validationIssues]
  );
  const unconfirmedAiQuestions = useMemo(() => findUnconfirmedAiQuestions(draft), [draft]);

  const totalQuestions = useMemo(
    () => draft.parts.reduce((acc, p) => acc + p.questions.length, 0),
    [draft]
  );

  const getNextQuestionNumber = (exam: Exam): number => {
    const allNums = exam.parts.flatMap((p) => p.questions.map((q) => q.number));
    return allNums.length > 0 ? Math.max(...allNums) + 1 : 1;
  };

  const selectPartAndQuestion = (pIdx: number, qIdx = 0) => {
    stopTts();
    setActivePartIdx(pIdx);
    setActiveQIdx(qIdx);
    setExpandedParts((prev) => (prev[pIdx] ? prev : { ...prev, [pIdx]: true }));
  };

  const togglePartExpanded = (pIdx: number) => {
    setExpandedParts((prev) => ({ ...prev, [pIdx]: !prev[pIdx] }));
  };

  const updateExamMeta = (patch: Partial<Exam>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const updatePart = (partIdx: number, updater: (p: ExamPart) => ExamPart) => {
    setDraft((prev) => ({
      ...prev,
      parts: prev.parts.map((p, idx) => (idx === partIdx ? updater(p) : p)),
    }));
  };

  const updateQuestion = (
    partIdx: number,
    qIdx: number,
    updater: (q: ExamQuestion) => ExamQuestion
  ) => {
    updatePart(partIdx, (p) => {
      const nextQs = p.questions.map((q, idx) => (idx === qIdx ? updater(q) : q));
      return {
        ...p,
        questions: nextQs,
        formRows:
          p.type === 'listening_form'
            ? nextQs.map((q) => ({
                label: q.prompt || `Field ${q.number}:`,
                qId: q.id,
                number: q.number,
              }))
            : p.formRows,
      };
    });
  };

  // --- Append Question Inside Part Dropdown ---
  const handleAddQuestionToPart = (pIdx: number) => {
    setErrorMsg('');
    const nextQIdx = draft.parts[pIdx]?.questions.length ?? 0;
    setDraft((prev) => adjustPartQuestionCount(prev, pIdx, 1));
    selectPartAndQuestion(pIdx, nextQIdx);
  };

  // --- Add Standard Template Part or Free-Form Part ---
  const handleAddTemplatePart = (partType: PartType) => {
    const nextNum = draft.parts.length + 1;
    const nextQNum = getNextQuestionNumber(draft);
    const created = createEmptyPartTemplate(partType, nextNum, nextQNum);
    const nextIdx = draft.parts.length;
    setDraft((prev) => renumberExamQuestions({ ...prev, parts: [...prev.parts, created] }));
    selectPartAndQuestion(nextIdx, 0);
    setShowAddPartMenu(false);
    setBuilderMode('visual');
  };

  const handleAddFreeFormPart = (layout: FreeFormLayout) => {
    const nextNum = draft.parts.length + 1;
    const nextQNum = getNextQuestionNumber(draft);
    const created = createFreeFormPart(nextNum, nextQNum, layout);
    const nextIdx = draft.parts.length;
    setDraft((prev) => renumberExamQuestions({ ...prev, parts: [...prev.parts, created] }));
    selectPartAndQuestion(nextIdx, 0);
    setShowAddPartMenu(false);
    setBuilderMode('visual');
  };

  const handleDeletePart = (idx: number) => {
    if (draft.parts.length <= 1) {
      setErrorMsg('Đề thi cần giữ lại ít nhất 1 Part.');
      return;
    }
    setErrorMsg('');
    setDraft((prev) =>
      renumberExamQuestions({
        ...prev,
        parts: prev.parts.filter((_, i) => i !== idx),
      })
    );
    selectPartAndQuestion(Math.max(0, idx - 1), 0);
  };

  const handleReorderParts = (fromIdx: number, toIdx: number) => {
    setDraft((prev) => reorderExamPartsAndSync(prev, fromIdx, toIdx));
    if (safePartIdx === fromIdx) {
      setActivePartIdx(toIdx);
    }
    setExpandedParts((prev) => ({ ...prev, [toIdx]: true }));
  };

  const handleDuplicateQuestion = (pIdx: number, qIdx: number) => {
    setDraft((prev) => {
      const targetPart = prev.parts[pIdx];
      if (!targetPart) return prev;
      const nextNum = getNextQuestionNumber(prev);
      const updatedPart = duplicateQuestionInPart(targetPart, qIdx, nextNum);
      return renumberExamQuestions({
        ...prev,
        parts: prev.parts.map((p, idx) => (idx === pIdx ? updatedPart : p)),
      });
    });
    selectPartAndQuestion(pIdx, qIdx + 1);
  };

  const handleDeleteQuestion = (pIdx: number, qIdx: number) => {
    const targetPart = draft.parts[pIdx];
    if (!targetPart || targetPart.questions.length <= 1) {
      setErrorMsg('Mỗi Part cần giữ ít nhất 1 câu hỏi.');
      return;
    }
    setErrorMsg('');
    const removed = targetPart.questions[qIdx];
    setDraft((prev) =>
      renumberExamQuestions({
        ...prev,
        parts: prev.parts.map((p, idx) => {
          if (idx !== pIdx) return p;
          const nextQs = p.questions.filter((_, i) => i !== qIdx);
          return {
            ...p,
            questions: nextQs,
            blocks:
              p.type === 'free_form' && p.blocks
                ? p.blocks.filter((b) => !(b.type === 'question' && b.qId === removed.id))
                : p.blocks,
          };
        }),
      })
    );
    setActiveQIdx(Math.max(0, qIdx - 1));
  };

  const handleReorderQuestions = (pIdx: number, fromQIdx: number, toQIdx: number) => {
    setDraft((prev) => reorderPartQuestionsAndSync(prev, pIdx, fromQIdx, toQIdx));
  };

  // --- Free-Form Block Operations ---
  const handleInsertFreeFormBlock = (
    pIdx: number,
    blockType: FreeFormBlockType,
    questionKind: FreeFormQuestionKind = 'mcq',
    insertAtIndex?: number
  ) => {
    setDraft((prev) => {
      const part = prev.parts[pIdx];
      if (!part || part.type !== 'free_form') return prev;
      const { part: updatedPart } = addBlockToFreeFormPart(
        part,
        blockType,
        questionKind,
        insertAtIndex
      );
      return renumberExamQuestions({
        ...prev,
        parts: prev.parts.map((p, idx) => (idx === pIdx ? updatedPart : p)),
      });
    });
  };

  const handleRemoveFreeFormBlock = (pIdx: number, blockId: string) => {
    setDraft((prev) => {
      const part = prev.parts[pIdx];
      if (!part || part.type !== 'free_form') return prev;
      const targetBlk = (part.blocks || []).find((b) => b.id === blockId);
      if (targetBlk?.type === 'question' && part.questions.length <= 1) {
        setErrorMsg('Part cần giữ lại ít nhất 1 câu hỏi.');
        return prev;
      }
      setErrorMsg('');
      const updatedPart = removeBlockFromFreeFormPart(part, blockId);
      return renumberExamQuestions({
        ...prev,
        parts: prev.parts.map((p, idx) => (idx === pIdx ? updatedPart : p)),
      });
    });
  };

  const handleReorderFreeFormBlocks = (pIdx: number, fromIdx: number, toIdx: number) => {
    setDraft((prev) => reorderFreeFormBlocksAndSync(prev, pIdx, fromIdx, toIdx));
  };

  // --- Exam-Level Actions ---
  const handleLoadExistingExam = (examId: string) => {
    const found = availableExams.find((e) => e.id === examId);
    if (!found) return;
    stopTts();
    setDraft(cloneExamForManualEdit(found));
    setActivePartIdx(0);
    setActiveQIdx(0);
    setExpandedParts({ 0: true });
    setBuilderMode('visual');
    setErrorMsg('');
    setStatusNotice(`Đã nạp "${found.title}" vào trình chỉnh sửa trực quan.`);
  };

  const handleCreateFresh = (skill: ExamSkill, freeForm = false) => {
    stopTts();
    const blank = createBlankExam(skill);
    if (freeForm) {
      blank.title = 'Đề thi tự thiết kế (Free-Form)';
      blank.parts = [createFreeFormPart(1, 1, 'split')];
    }
    setDraft(blank);
    setActivePartIdx(0);
    setActiveQIdx(0);
    setExpandedParts({ 0: true });
    setBuilderMode('visual');
    setErrorMsg('');
    setStatusNotice(
      freeForm ? 'Đã tạo đề Free-Form mới sẵn sàng kéo thả.' : 'Đã tạo bộ đề mẫu mới.'
    );
  };

  const handleSanitizeAllInstructions = () => {
    let cleanedCount = 0;
    setDraft((prev) => ({
      ...prev,
      parts: prev.parts.map((p) => {
        const res = sanitizePaperInstruction(p.instruction);
        if (res.removedPhrases.length > 0) cleanedCount += 1;
        return { ...p, instruction: res.cleaned };
      }),
    }));
    setStatusNotice(
      cleanedCount > 0
        ? `Đã chuẩn hóa chỉ dẫn thi online cho ${cleanedCount} Part.`
        : 'Tất cả chỉ dẫn đã đạt chuẩn đề thi số.'
    );
  };

  const handleExportDraftJson = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeName = (draft.title || 'exam-draft')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    link.download = `${safeName || 'exam-draft'}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setStatusNotice('Đã tải xuống bản nháp JSON.');
  };

  const handleAuditionTts = (script: string) => {
    if (!script.trim()) return;
    if (isAuditioningTts) {
      stopTts();
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setErrorMsg('Trình duyệt hiện tại không hỗ trợ Web Speech TTS.');
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(script);
    utter.lang = 'en-GB';
    utter.rate = 0.94;
    utter.onend = () => setIsAuditioningTts(false);
    utter.onerror = () => setIsAuditioningTts(false);
    setIsAuditioningTts(true);
    window.speechSynthesis.speak(utter);
  };

  const handleUploadAudioFile = async (
    targetKey: string,
    file: File,
    onDone: (url: string) => void
  ) => {
    setErrorMsg('');
    if (file.size > MAX_AUDIO_FILE_SIZE_MB * 1024 * 1024) {
      setErrorMsg(`File audio vượt quá giới hạn ${MAX_AUDIO_FILE_SIZE_MB}MB.`);
      return;
    }
    setUploadingAudioKey(targetKey);
    try {
      const uploaded = await uploadAudioFileToServer(file);
      onDone(uploaded.url);
      setStatusNotice(`Đã tải lên file audio "${file.name}" (${uploaded.url}).`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tải file audio lên máy chủ.');
    } finally {
      setUploadingAudioKey((prev) => (prev === targetKey ? null : prev));
    }
  };

  // --- Direct Image Upload & Paper PDF/Image Cropper ---
  const applyImageToTarget = (
    target: BuilderCropTarget,
    imageUrl: string,
    box?: NormalizedBox2D,
    pageNum?: number
  ) => {
    if (target.kind === 'question') {
      updateQuestion(target.partIdx, target.qIdx, (q) => ({
        ...q,
        cardImageDataUrl: imageUrl,
        visualBox: box ?? q.visualBox,
        visualPage: pageNum ?? q.visualPage,
      }));
    } else if (target.kind === 'story_add') {
      updatePart(target.partIdx, (p) => ({
        ...p,
        storyImages: [...(p.storyImages || []), imageUrl],
        storyPictureBoxes: box ? [...(p.storyPictureBoxes || []), box] : p.storyPictureBoxes,
        storyPicturePages: pageNum
          ? [...(p.storyPicturePages || []), pageNum]
          : p.storyPicturePages,
      }));
    } else if (target.kind === 'story_replace') {
      updatePart(target.partIdx, (p) => {
        const nextImgs = [...(p.storyImages || [])];
        nextImgs[target.imgIdx] = imageUrl;
        return { ...p, storyImages: nextImgs };
      });
    } else if (target.kind === 'freeform_block') {
      updatePart(target.partIdx, (p) => ({
        ...p,
        blocks: (p.blocks || []).map((b) =>
          b.id === target.blockId ? { ...b, imageDataUrl: imageUrl } : b
        ),
      }));
    }
  };

  const triggerDirectImageUpload = (target: BuilderCropTarget) => {
    setDirectUploadTarget(target);
    directImgInputRef.current?.click();
  };

  const handleDirectImageSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !directUploadTarget) return;
    setErrorMsg('');
    try {
      const dataUrl = await readImageFileAsCompressedDataUrl(file, 1000, 0.9);
      applyImageToTarget(directUploadTarget, dataUrl);
      setStatusNotice(`Đã chèn ảnh vào ${directUploadTarget.label}.`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tải ảnh lên.');
    } finally {
      setDirectUploadTarget(null);
    }
  };

  const startCropForTarget = (target: BuilderCropTarget) => {
    setCropTarget(target);
    if (refPages.length === 0) {
      refUploadInputRef.current?.click();
    } else {
      setLeftRailTab('paper');
    }
  };

  const handleReferenceFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg('');
    setLoadingRef(true);
    loadedRefImgs.current.clear();

    try {
      const isPdf =
        file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      if (isPdf) {
        const rendered = await renderPdfFileToPageImages(file, { maxPages: 20, scale: 1.75 });
        setRefPages(rendered.pages.map((p) => p.dataUrl));
      } else {
        const url = await readImageFileAsCompressedDataUrl(file, 1600, 0.92);
        setRefPages([url]);
      }
      setRefPageIdx(0);
      setRefFileName(file.name);
      setLeftRailTab('paper');
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể đọc tài liệu tham khảo để cắt ảnh.'
      );
    } finally {
      setLoadingRef(false);
    }
  };

  const getRefCoords = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = refOverlayRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1000, Math.round(((e.clientX - rect.left) / rect.width) * 1000))),
      y: Math.max(0, Math.min(1000, Math.round(((e.clientY - rect.top) / rect.height) * 1000))),
    };
  };

  const finalizeRefCrop = async () => {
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
      let img = loadedRefImgs.current.get(refPageIdx);
      if (!img) {
        img = await loadImageElement(refPages[refPageIdx]);
        loadedRefImgs.current.set(refPageIdx, img);
      }
      const croppedUrl = cropRegionFromImage(img, box, 4);
      if (croppedUrl) {
        applyImageToTarget(cropTarget, croppedUrl, box, refPageIdx + 1);
        setStatusNotice(`Đã cắt ảnh từ trang ${refPageIdx + 1} vào ${cropTarget.label}.`);
      }
      setCropTarget(null);
    } catch {
      setErrorMsg('Không thể cắt ảnh từ tài liệu gốc.');
    }
  };

  const handleSave = async () => {
    setErrorMsg('');
    const normalized = renumberExamQuestions(draft);
    const issues = validateExamForAuthoring(normalized);
    const blocking = issues.filter((i) => i.severity === 'error');
    if (blocking.length > 0) {
      setErrorMsg(blocking[0].message);
      selectPartAndQuestion(blocking[0].partIdx, blocking[0].qIdx ?? 0);
      setBuilderMode('visual');
      return;
    }

    const desiredStatus: 'draft' | 'published' =
      normalized.status === 'published' ? 'published' : 'draft';
    if (desiredStatus === 'published') {
      const publishCheck = canPublishExam(normalized);
      if (!publishCheck.ok) {
        setErrorMsg(publishCheck.error);
        const firstUnconfirmed = findUnconfirmedAiQuestions(normalized)[0];
        if (firstUnconfirmed) {
          selectPartAndQuestion(firstUnconfirmed.partIdx, firstUnconfirmed.qIdx);
        }
        setBuilderMode('visual');
        return;
      }
    }

    setIsSaving(true);
    try {
      const cleanedExam: Exam = {
        ...normalized,
        title: normalized.title.trim(),
        status: desiredStatus,
        source: normalized.source === 'builtin' ? 'manual' : normalized.source || 'manual',
        createdAt: normalized.createdAt || new Date().toISOString().slice(0, 16).replace('T', ' '),
        parts: normalized.parts.map((p, idx) => ({
          ...p,
          partNumber: idx + 1,
          instruction: sanitizePaperInstruction(p.instruction || '').cleaned,
        })),
      };
      await onSaveExam(cleanedExam);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể lưu đề thi.');
    } finally {
      setIsSaving(false);
    }
  };

  const liveDragBox =
    dragStart && dragCurrent
      ? [
          Math.min(dragStart.y, dragCurrent.y),
          Math.min(dragStart.x, dragCurrent.x),
          Math.max(dragStart.y, dragCurrent.y),
          Math.max(dragStart.x, dragCurrent.x),
        ]
      : null;

  const startDragNewBlock = (
    e: React.DragEvent,
    blockType: FreeFormBlockType,
    questionKind?: FreeFormQuestionKind
  ) => {
    const payload: DragNewBlockPayload = { blockType, questionKind };
    e.dataTransfer.setData(DRAG_NEW_BLOCK_MIME, JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'copy';
  };

  return (
    <div className="space-y-3">
      {/* Hidden File Inputs */}
      <input
        ref={directImgInputRef}
        type="file"
        accept="image/*"
        onChange={handleDirectImageSelected}
        className="sr-only"
        aria-label="Tải ảnh trực tiếp"
      />
      <input
        ref={refUploadInputRef}
        type="file"
        accept="image/*,application/pdf,.pdf"
        onChange={handleReferenceFileSelected}
        className="sr-only"
        aria-label="Tải đề giấy PDF hoặc ảnh để cắt"
      />

      {/* ===================================================================== */}
      {/* SINGLE MINIMALIST STUDIO BAR (Visual Edit | Test Preview + Save)      */}
      {/* ===================================================================== */}
      <div className="bg-white border border-[#D5DDE7] rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 portal-card">
        <div className="flex items-center gap-2 flex-wrap">
          <div
            role="tablist"
            aria-label="Chế độ trình tạo đề"
            className="inline-flex items-center bg-[#F1F5F9] p-0.5 rounded-lg"
          >
            <button
              type="button"
              role="tab"
              aria-selected={builderMode === 'visual'}
              onClick={() => setBuilderMode('visual')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-display font-bold transition whitespace-nowrap cursor-pointer ${
                builderMode === 'visual'
                  ? 'bg-white text-[#4338CA] shadow-xs'
                  : 'text-[#52627A] hover:text-[#14213D]'
              }`}
            >
              <FilePenLine className="w-3.5 h-3.5" aria-hidden="true" />
              Chỉnh sửa trực quan
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={builderMode === 'preview'}
              onClick={() => setBuilderMode('preview')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-display font-bold transition whitespace-nowrap cursor-pointer ${
                builderMode === 'preview'
                  ? 'bg-white text-[#4338CA] shadow-xs'
                  : 'text-[#52627A] hover:text-[#14213D]'
              }`}
            >
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              Thi thử
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowSettingsPanel((v) => !v)}
            aria-expanded={showSettingsPanel}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-display font-bold transition whitespace-nowrap cursor-pointer ${
              showSettingsPanel
                ? 'bg-indigo-50 border-indigo-200 text-[#4338CA]'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Cài đặt</span>
            {errorIssues.length > 0 && (
              <span className="font-mono text-[10px] text-rose-600">({errorIssues.length})</span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {availableExams.length > 0 && (
            <select
              aria-label="Mở đề có sẵn để chỉnh sửa"
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) {
                  handleLoadExistingExam(e.target.value);
                  e.target.value = '';
                }
              }}
              className="hidden sm:block text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-700 font-semibold max-w-[175px] outline-none focus:border-[#4338CA]"
            >
              <option value="">Đổi đề sửa...</option>
              {availableExams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.title}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Trạng thái phát hành đề thi"
            data-testid="builder-status-select"
            value={draft.status === 'published' ? 'published' : 'draft'}
            onChange={(e) => {
              const nextStatus = e.target.value as 'draft' | 'published';
              if (nextStatus === 'published' && unconfirmedAiQuestions.length > 0) {
                setErrorMsg(
                  `Còn ${unconfirmedAiQuestions.length} câu đáp án AI đề xuất chưa xác nhận (Câu ${unconfirmedAiQuestions
                    .map((u) => u.number)
                    .join(', ')}). Hãy xác nhận từng câu trước khi phát hành.`
                );
                const first = unconfirmedAiQuestions[0];
                if (first) selectPartAndQuestion(first.partIdx, first.qIdx);
                return;
              }
              setErrorMsg('');
              updateExamMeta({ status: nextStatus });
            }}
            className={`text-xs border rounded-lg px-2.5 py-1.5 font-display font-bold outline-none cursor-pointer ${
              draft.status === 'published'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-amber-300 bg-amber-50 text-amber-900'
            }`}
          >
            <option value="draft">Bản nháp (Draft)</option>
            <option value="published" disabled={unconfirmedAiQuestions.length > 0}>
              Phát hành (Published)
            </option>
          </select>

          <button
            type="button"
            disabled={isSaving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-50 text-white font-display font-bold text-xs transition whitespace-nowrap cursor-pointer"
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {draft.status === 'published' ? 'Lưu & Phát hành' : 'Lưu bản nháp'}
          </button>
        </div>
      </div>

      {/* Prominent banner when unconfirmed AI-suggested answers remain */}
      {unconfirmedAiQuestions.length > 0 && (
        <div
          role="status"
          data-testid="unconfirmed-ai-banner"
          className="bg-amber-50 border border-amber-300 text-amber-950 rounded-xl px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2 font-semibold">
            <Sparkles className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
            <span>
              Còn <strong>{unconfirmedAiQuestions.length}</strong> câu có đáp án do AI đề xuất chưa
              xác nhận (Câu {unconfirmedAiQuestions.map((u) => u.number).join(', ')}). Đề sẽ giữ ở
              trạng thái <strong>Bản nháp</strong> cho tới khi bạn xác nhận hết.
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              const first = unconfirmedAiQuestions[0];
              if (first) {
                selectPartAndQuestion(first.partIdx, first.qIdx);
                setBuilderMode('visual');
              }
            }}
            className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-display font-bold text-[11px] whitespace-nowrap cursor-pointer"
          >
            Xem câu {unconfirmedAiQuestions[0].number}
          </button>
        </div>
      )}

      {/* Collapsible Compact Exam Settings Drawer */}
      {showSettingsPanel && (
        <div className="bg-white border border-[#D5DDE7] rounded-xl p-4 space-y-3.5 portal-card">
          <div className="grid sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-5 space-y-1">
              <label className="block text-[11px] font-bold text-slate-600">Tên bộ đề</label>
              <input
                type="text"
                value={draft.title}
                onChange={(e) => updateExamMeta({ title: e.target.value })}
                className="w-full px-3 py-1.5 text-sm font-semibold border border-slate-300 rounded-lg focus:border-[#4338CA] outline-none"
              />
            </div>
            <div className="sm:col-span-3 space-y-1">
              <label className="block text-[11px] font-bold text-slate-600">Kỹ năng</label>
              <select
                value={draft.skill}
                onChange={(e) => updateExamMeta({ skill: e.target.value as ExamSkill })}
                className="w-full px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
              >
                <option value="reading_writing">Reading &amp; Writing</option>
                <option value="listening">Listening</option>
              </select>
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label className="block text-[11px] font-bold text-slate-600">Thời gian (phút)</label>
              <input
                type="number"
                min={5}
                max={180}
                value={draft.durationMinutes}
                onChange={(e) =>
                  updateExamMeta({
                    durationMinutes: Math.max(5, Number(e.target.value) || 30),
                  })
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums font-bold border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="button"
                onClick={() => setShowSettingsPanel(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-2.5">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={Boolean(draft.showAnswersAfterSubmit)}
                onChange={(e) =>
                  updateExamMeta({ showAnswersAfterSubmit: e.target.checked })
                }
                className="w-4 h-4 rounded border-slate-300 accent-[#4338CA]"
              />
              <span>Hiện đáp án sau khi nộp</span>
              <span className="font-normal text-slate-400">
                (mặc định tắt — thí sinh chỉ thấy câu nào đúng/sai)
              </span>
            </label>

            <AudioSourceEditor
              compact
              label="Audio gốc cho toàn bộ đề thi (tùy chọn — dùng chung cho các Part Listening chưa có audio riêng)"
              audioUrl={draft.audioUrl}
              onChangeAudioUrl={(nextUrl) => updateExamMeta({ audioUrl: nextUrl })}
              isUploading={uploadingAudioKey === 'exam-audio'}
              onUploadFile={(file) =>
                handleUploadAudioFile('exam-audio', file, (url) =>
                  updateExamMeta({ audioUrl: url })
                )
              }
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleCreateFresh('reading_writing', true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-[#4338CA] font-bold cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                Đề Free-Form mới
              </button>
              <button
                type="button"
                onClick={() => handleCreateFresh('reading_writing', false)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                Mẫu Reading &amp; Writing
              </button>
              <button
                type="button"
                onClick={() => handleCreateFresh('listening', false)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                Mẫu Listening
              </button>
              <button
                type="button"
                onClick={handleSanitizeAllInstructions}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#4338CA]" />
                Lọc chỉ dẫn thi giấy
              </button>
              <button
                type="button"
                onClick={handleExportDraftJson}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Xuất JSON
              </button>
            </div>

            <span className="font-mono tabular-nums text-slate-500">
              {draft.parts.length} Parts · {totalQuestions} câu hỏi
            </span>
          </div>

          {validationIssues.length > 0 && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-2.5 space-y-1">
              {validationIssues.slice(0, 5).map((iss) => (
                <button
                  key={iss.id}
                  type="button"
                  onClick={() => {
                    selectPartAndQuestion(iss.partIdx, iss.qIdx ?? 0);
                    setBuilderMode('visual');
                    setShowSettingsPanel(false);
                  }}
                  className={`w-full text-left flex items-center gap-1.5 text-xs font-semibold hover:underline cursor-pointer ${
                    iss.severity === 'error' ? 'text-rose-700' : 'text-amber-900'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{iss.message}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Alerts */}
      {errorMsg && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-3.5 py-2 text-xs font-semibold flex items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            {errorMsg}
          </span>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            aria-label="Đóng lỗi"
            className="cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {statusNotice && (
        <div
          role="status"
          className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-3.5 py-2 text-xs font-semibold flex items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            {statusNotice}
          </span>
          <button
            type="button"
            onClick={() => setStatusNotice('')}
            aria-label="Đóng thông báo"
            className="cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MAIN STUDIO WORKSPACE (Left Structure & Blocks Rail + Live Preview)   */}
      {/* ===================================================================== */}
      <div className="grid lg:grid-cols-12 gap-3.5 items-start">
        {/* LEFT RAIL: Collapsible Part Dropdowns (Q1, Q2, Q3...) + Free-Form Block Palette + Paper Cropper */}
        <aside
          aria-label="Cấu trúc đề thi và khối kéo thả"
          className={`${
            leftRailTab === 'paper' && refPages.length > 0 ? 'lg:col-span-5' : 'lg:col-span-3'
          } bg-white border border-[#D5DDE7] rounded-xl overflow-hidden portal-card lg:sticky lg:top-3 flex flex-col`}
        >
          <div className="grid grid-cols-2 border-b border-slate-200 bg-[#F8FAFC] shrink-0">
            <button
              type="button"
              onClick={() => setLeftRailTab('structure')}
              className={`py-2 px-2.5 text-xs font-display font-bold flex items-center justify-center gap-1.5 border-b-2 transition cursor-pointer ${
                leftRailTab === 'structure'
                  ? 'border-[#4338CA] text-[#4338CA] bg-white'
                  : 'border-transparent text-[#52627A]'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Cấu trúc</span>
            </button>
            <button
              type="button"
              onClick={() => setLeftRailTab('paper')}
              className={`py-2 px-2.5 text-xs font-display font-bold flex items-center justify-center gap-1.5 border-b-2 transition cursor-pointer ${
                leftRailTab === 'paper'
                  ? 'border-[#4338CA] text-[#4338CA] bg-white'
                  : 'border-transparent text-[#52627A]'
              }`}
            >
              <Crop className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Đề giấy ({refPages.length})</span>
            </button>
          </div>

          {leftRailTab === 'structure' && (
            <div className="p-2.5 space-y-3">
              {/* Collapsible Part Accordion Dropdowns listing Q1, Q2, Q3... */}
              <div className="space-y-1.5">
                {draft.parts.map((part, pIdx) => {
                  const isSelected = pIdx === safePartIdx;
                  const isExpanded = !!expandedParts[pIdx];
                  const isFreeForm = part.type === 'free_form';
                  return (
                    <div
                      key={`part-row-${pIdx}`}
                      onDragOver={(e) => {
                        if (e.dataTransfer.types.includes(DRAG_PART_MIME)) {
                          e.preventDefault();
                          setDragOverPartIdx(pIdx);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverPartIdx === pIdx) setDragOverPartIdx(null);
                      }}
                      onDrop={(e) => {
                        const raw = e.dataTransfer.getData(DRAG_PART_MIME);
                        setDragOverPartIdx(null);
                        if (raw !== '') {
                          e.preventDefault();
                          const fromIdx = Number(raw);
                          if (!Number.isNaN(fromIdx) && fromIdx !== pIdx) {
                            handleReorderParts(fromIdx, pIdx);
                          }
                        }
                      }}
                      className={`rounded-lg border overflow-hidden transition ${
                        dragOverPartIdx === pIdx
                          ? 'border-t-2 border-t-[#4338CA] border-indigo-200 bg-indigo-50/30'
                          : isSelected
                            ? 'border-[#4338CA]/50 bg-white'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      {/* Part Header Row (Draggable to reorder Parts) */}
                      <div
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData(DRAG_PART_MIME, String(pIdx));
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        className={`group px-2 py-2 flex items-center justify-between gap-1 transition ${
                          isSelected ? 'bg-indigo-50/45' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (isSelected) {
                              togglePartExpanded(pIdx);
                            } else {
                              selectPartAndQuestion(pIdx, 0);
                            }
                          }}
                          className="flex items-center gap-1.5 flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <GripVertical
                            className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-500 cursor-grab shrink-0"
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`font-mono text-[11px] font-bold shrink-0 ${
                                  isSelected ? 'text-[#4338CA]' : 'text-slate-500'
                                }`}
                              >
                                P{part.partNumber}
                              </span>
                              <span className="text-xs font-display font-bold text-[#14213D] truncate">
                                {part.title
                                  .replace(/^Part\s+\d+\s*[:(-]?\s*/i, '')
                                  .replace(/\)$/, '') || part.title}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                              {isFreeForm && (
                                <span className="font-semibold text-[#4338CA]">
                                  {(part.freeFormLayout || 'split') === 'split'
                                    ? 'Tự do · 2 cột'
                                    : 'Tự do · 1 cột'}
                                </span>
                              )}
                              {!isExpanded && (
                                <span className="font-mono tabular-nums">
                                  {part.questions.length} câu
                                </span>
                              )}
                            </div>
                          </div>
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0">
                          {draft.parts.length > 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeletePart(pIdx);
                              }}
                              aria-label={`Xóa Part ${part.partNumber}`}
                              title="Xóa Part này"
                              className="p-1 text-slate-300 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid={`toggle-part-${part.partNumber}`}
                            aria-expanded={isExpanded}
                            aria-label={
                              isExpanded
                                ? `Thu gọn danh sách câu Part ${part.partNumber}`
                                : `Mở rộng danh sách câu Part ${part.partNumber}`
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              togglePartExpanded(pIdx);
                            }}
                            className="p-1 text-slate-400 hover:text-[#14213D] rounded hover:bg-slate-100 cursor-pointer"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Collapsible Dropdown Body: Q1, Q2, Q3... + Single Add Question Button */}
                      {isExpanded && (
                        <div
                          data-testid={`part-dropdown-${part.partNumber}`}
                          className="border-t border-slate-100 bg-[#F8FAFC]/70 p-1.5 space-y-1"
                        >
                          {part.questions.map((q, qIdx) => {
                            const isQActive = isSelected && qIdx === safeQIdx;
                            const isQDragOver =
                              dragOverOutlineQ?.partIdx === pIdx && dragOverOutlineQ?.qIdx === qIdx;
                            const qLabel =
                              q.cardTitle?.trim() ||
                              q.prompt?.trim() ||
                              `Câu hỏi ${q.number}`;

                            const qIsAiSuggested =
                              !isWritingQuestion(part, q) &&
                              resolveQuestionAnswerSource(q, draft.source) === 'ai_suggested';

                            return (
                              <div
                                key={q.id}
                                draggable
                                onDragStart={(e) => {
                                  e.stopPropagation();
                                  e.dataTransfer.setData(
                                    DRAG_OUTLINE_Q_MIME,
                                    JSON.stringify({ partIdx: pIdx, qIdx })
                                  );
                                  e.dataTransfer.effectAllowed = 'move';
                                }}
                                onDragOver={(e) => {
                                  if (e.dataTransfer.types.includes(DRAG_OUTLINE_Q_MIME)) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setDragOverOutlineQ({ partIdx: pIdx, qIdx });
                                  }
                                }}
                                onDragLeave={() => {
                                  if (
                                    dragOverOutlineQ?.partIdx === pIdx &&
                                    dragOverOutlineQ?.qIdx === qIdx
                                  ) {
                                    setDragOverOutlineQ(null);
                                  }
                                }}
                                onDrop={(e) => {
                                  const raw = e.dataTransfer.getData(DRAG_OUTLINE_Q_MIME);
                                  setDragOverOutlineQ(null);
                                  if (raw) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    try {
                                      const payload = JSON.parse(raw) as {
                                        partIdx: number;
                                        qIdx: number;
                                      };
                                      if (payload.partIdx === pIdx && payload.qIdx !== qIdx) {
                                        handleReorderQuestions(pIdx, payload.qIdx, qIdx);
                                        if (isSelected && safeQIdx === payload.qIdx) {
                                          setActiveQIdx(qIdx);
                                        }
                                      }
                                    } catch {
                                      // ignore malformed drag payload
                                    }
                                  }
                                }}
                                className={`group/q flex items-center justify-between gap-1 rounded-md px-1.5 py-1 transition ${
                                  isQDragOver
                                    ? 'border-t-2 border-t-[#4338CA] bg-indigo-50/70'
                                    : isQActive
                                      ? 'bg-white border border-[#4338CA]/40 shadow-2xs'
                                      : qIsAiSuggested
                                        ? 'bg-amber-50/80 border border-amber-300/80'
                                        : 'border border-transparent hover:bg-white/90 hover:border-slate-200/80'
                                }`}
                              >
                                <button
                                  type="button"
                                  data-testid={`outline-q-${q.number}`}
                                  onClick={() => selectPartAndQuestion(pIdx, qIdx)}
                                  className="flex items-center gap-1.5 flex-1 min-w-0 text-left cursor-pointer"
                                >
                                  <GripVertical
                                    className="w-3 h-3 text-slate-300 opacity-0 group-hover/q:opacity-100 cursor-grab shrink-0 transition-opacity"
                                    aria-hidden="true"
                                  />
                                  <span
                                    className={`font-mono tabular-nums text-[11px] font-bold shrink-0 ${
                                      isQActive
                                        ? 'text-[#4338CA]'
                                        : qIsAiSuggested
                                          ? 'text-amber-800'
                                          : 'text-slate-500'
                                    }`}
                                  >
                                    Q{q.number}
                                  </span>
                                  <span
                                    className={`text-[11px] truncate ${
                                      isQActive
                                        ? 'font-semibold text-[#14213D]'
                                        : 'text-slate-600'
                                    }`}
                                  >
                                    {qLabel}
                                  </span>
                                  {qIsAiSuggested && (
                                    <span
                                      title="Đáp án AI đề xuất — cần xác nhận"
                                      className="ml-auto px-1 py-0.2 rounded bg-amber-200 text-amber-900 font-mono text-[9px] font-bold shrink-0"
                                    >
                                      AI
                                    </span>
                                  )}
                                </button>

                                {part.questions.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteQuestion(pIdx, qIdx);
                                    }}
                                    aria-label={`Xóa câu ${q.number}`}
                                    title={`Xóa câu ${q.number}`}
                                    className="p-0.5 text-slate-300 opacity-0 group-hover/q:opacity-100 hover:text-rose-600 cursor-pointer transition-opacity shrink-0"
                                  >
                                    <X className="w-3 h-3" aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            );
                          })}

                          <button
                            type="button"
                            data-testid={`add-q-part-${part.partNumber}`}
                            onClick={() => handleAddQuestionToPart(pIdx)}
                            className="w-full mt-1 py-1 px-2 rounded-md border border-dashed border-slate-300 hover:border-[#4338CA]/60 hover:bg-indigo-50/40 text-[11px] font-semibold text-slate-600 hover:text-[#4338CA] flex items-center justify-center gap-1 transition cursor-pointer"
                          >
                            <Plus className="w-3 h-3" aria-hidden="true" />
                            Thêm câu
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Add Part Trigger + Dual Picker (Free-Form + Standard Templates) */}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setShowAddPartMenu((v) => !v)}
                  aria-expanded={showAddPartMenu}
                  className="w-full py-2 px-3 rounded-lg border border-dashed border-[#4338CA]/50 bg-indigo-50/40 hover:bg-indigo-50 text-[#4338CA] text-xs font-display font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Thêm Part (Template / Free-Form)
                </button>

                {showAddPartMenu && (
                  <div className="border border-slate-200 rounded-lg bg-[#F8FAFC] p-2.5 space-y-2.5">
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-display font-bold text-[#4338CA]">
                        Free-Form (Tự do kéo thả)
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleAddFreeFormPart('split')}
                          className="flex items-center justify-center gap-1 px-2 py-2 rounded-md bg-white border border-indigo-200 hover:border-[#4338CA] text-[11px] font-bold text-[#14213D] cursor-pointer"
                        >
                          <Columns2 className="w-3.5 h-3.5 text-[#4338CA]" aria-hidden="true" />
                          Chia đôi 2 cột
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddFreeFormPart('single')}
                          className="flex items-center justify-center gap-1 px-2 py-2 rounded-md bg-white border border-indigo-200 hover:border-[#4338CA] text-[11px] font-bold text-[#14213D] cursor-pointer"
                        >
                          <Rows3 className="w-3.5 h-3.5 text-[#4338CA]" aria-hidden="true" />
                          1 cột tự do
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1 border-t border-slate-200 pt-2">
                      <div className="text-[11px] font-display font-bold text-slate-600">
                        Template phần thi chuẩn
                      </div>
                      <div className="space-y-1 max-h-48 overflow-y-auto pr-0.5">
                        {STANDARD_TEMPLATE_ITEMS.map((item) => (
                          <button
                            key={item.type}
                            type="button"
                            onClick={() => handleAddTemplatePart(item.type)}
                            className="w-full text-left px-2.5 py-1.5 rounded-md bg-white border border-slate-200 hover:border-[#4338CA] text-[11px] font-semibold text-[#14213D] transition cursor-pointer"
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* FREE-FORM DRAGGABLE BLOCK PALETTE (Active when editing a Free-Form Part) */}
              {activePart?.type === 'free_form' && (
                <div className="border-t border-slate-200 pt-3 space-y-2.5">
                  <div className="text-[11px] font-display font-bold text-[#14213D]">
                    Kéo thả khối vào bản Preview
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold text-slate-500">Nội dung</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {FREEFORM_CONTENT_BLOCKS.map(({ blockType, label, icon: Icon }) => (
                        <button
                          key={blockType}
                          type="button"
                          draggable
                          onDragStart={(e) => startDragNewBlock(e, blockType)}
                          onClick={() => handleInsertFreeFormBlock(safePartIdx, blockType)}
                          title="Kéo thả vào bản Preview hoặc bấm để thêm"
                          className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 bg-[#F8FAFC] hover:border-[#4338CA] hover:bg-indigo-50/40 text-xs font-semibold text-[#14213D] transition cursor-grab active:cursor-grabbing"
                        >
                          <Icon className="w-3.5 h-3.5 text-[#4338CA] shrink-0" />
                          <span className="truncate">{label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold text-slate-500">Câu hỏi</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {FREEFORM_QUESTION_BLOCKS.map(({ questionKind, label, icon: Icon }) => (
                        <button
                          key={questionKind}
                          type="button"
                          draggable
                          onDragStart={(e) => startDragNewBlock(e, 'question', questionKind)}
                          onClick={() =>
                            handleInsertFreeFormBlock(safePartIdx, 'question', questionKind)
                          }
                          title="Kéo thả vào bản Preview hoặc bấm để thêm câu hỏi"
                          className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-indigo-200/80 bg-white hover:border-[#4338CA] hover:bg-indigo-50/40 text-xs font-semibold text-[#14213D] transition cursor-grab active:cursor-grabbing"
                        >
                          <Icon className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                          <span className="truncate">{label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Paper PDF / Image Manual Cropper Tab */}
          {leftRailTab === 'paper' && (
            <div className="p-3 space-y-2.5">
              {refPages.length === 0 ? (
                <div className="py-8 text-center space-y-2.5">
                  <Crop className="w-6 h-6 text-[#4338CA] mx-auto" aria-hidden="true" />
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Tải file PDF hoặc ảnh chụp đề giấy để khoanh vùng cắt trực tiếp ảnh vào câu hỏi.
                  </p>
                  <button
                    type="button"
                    disabled={loadingRef}
                    onClick={() => refUploadInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#4338CA] hover:bg-[#3730A3] text-white text-xs font-display font-bold cursor-pointer"
                  >
                    {loadingRef ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    Chọn file PDF / Ảnh
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-700 truncate">{refFileName}</span>
                    <button
                      type="button"
                      onClick={() => refUploadInputRef.current?.click()}
                      className="text-[11px] font-semibold text-[#4338CA] hover:underline shrink-0 cursor-pointer"
                    >
                      Đổi file
                    </button>
                  </div>

                  {cropTarget && (
                    <div className="bg-amber-50 border border-amber-300 text-amber-950 rounded-lg px-2.5 py-2 text-[11px] font-semibold flex items-center justify-between gap-2">
                      <span>Kéo chuột khoanh vùng cho: {cropTarget.label}</span>
                      <button
                        type="button"
                        onClick={() => setCropTarget(null)}
                        className="underline shrink-0 cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  )}

                  {refPages.length > 1 && (
                    <div className="flex items-center gap-1 overflow-x-auto pb-1">
                      {refPages.map((_, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setRefPageIdx(idx)}
                          className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold shrink-0 cursor-pointer ${
                            idx === refPageIdx
                              ? 'bg-[#4338CA] text-white'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          Tr {idx + 1}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="max-h-[460px] overflow-auto border border-slate-200 rounded-lg bg-slate-100 p-1.5">
                    <div
                      ref={refOverlayRef}
                      onMouseDown={(e) => {
                        if (!cropTarget) return;
                        e.preventDefault();
                        const c = getRefCoords(e);
                        if (c) {
                          setDragStart(c);
                          setDragCurrent(c);
                        }
                      }}
                      onMouseMove={(e) => {
                        if (!dragStart) return;
                        const c = getRefCoords(e);
                        if (c) setDragCurrent(c);
                      }}
                      onMouseUp={finalizeRefCrop}
                      className={`relative inline-block select-none ${
                        cropTarget ? 'cursor-crosshair' : ''
                      }`}
                    >
                      <img
                        src={refPages[refPageIdx]}
                        alt={`Trang ${refPageIdx + 1}`}
                        draggable={false}
                        className="w-full h-auto block rounded border border-slate-300 bg-white"
                      />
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
                </>
              )}
            </div>
          )}
        </aside>

        {/* RIGHT MAIN WORKSPACE: WYSIWYG LIVE PREVIEW OR INTERACTIVE STUDENT TEST */}
        <div
          className={`${
            leftRailTab === 'paper' && refPages.length > 0 ? 'lg:col-span-7' : 'lg:col-span-9'
          } min-w-0`}
        >
          {builderMode === 'visual' ? (
            <LivePreviewCanvas
              exam={draft}
              partIdx={safePartIdx}
              activeQIdx={safeQIdx}
              onSelectPartAndQuestion={selectPartAndQuestion}
              onUpdateExamMeta={updateExamMeta}
              onUpdatePart={updatePart}
              onUpdateQuestion={updateQuestion}
              onDuplicateQuestion={handleDuplicateQuestion}
              onDeleteQuestion={handleDeleteQuestion}
              onReorderQuestions={handleReorderQuestions}
              onInsertFreeFormBlock={handleInsertFreeFormBlock}
              onRemoveFreeFormBlock={handleRemoveFreeFormBlock}
              onReorderFreeFormBlocks={handleReorderFreeFormBlocks}
              onDirectImageUpload={triggerDirectImageUpload}
              onStartPaperCrop={startCropForTarget}
              isAuditioningTts={isAuditioningTts}
              onAuditionTts={handleAuditionTts}
              uploadingAudioKey={uploadingAudioKey}
              onUploadAudio={handleUploadAudioFile}
            />
          ) : (
            /* INTERACTIVE STUDENT TEST PREVIEW (Exact Guest Experience) */
            <div className="space-y-2.5">
              <div className="bg-white border border-[#D5DDE7] rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-display font-bold text-[#14213D]">
                  Chế độ Thi thử — Giao diện thật thí sinh sẽ thấy
                </span>
                <div className="flex items-center gap-2">
                  <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg">
                    {(
                      [
                        ['default', 'Sáng'],
                        ['inverted', 'Đảo màu'],
                        ['yellow-on-black', 'Vàng/Đen'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setPreviewTheme(id)}
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                          previewTheme === id
                            ? 'bg-white text-[#14213D] shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewAnswers({});
                      setPreviewFlagged({});
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 font-semibold text-slate-600 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    Làm lại
                  </button>
                </div>
              </div>

              <div
                data-testid="student-test-preview"
                className={`border border-[#D5DDE7] rounded-xl overflow-hidden shadow-sm h-[620px] flex flex-col portal-canvas portal-font-base ${PREVIEW_THEME_MAP[previewTheme]}`}
              >
                <div className="bg-[#14213D] text-white h-11 px-4 flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="px-1.5 py-0.5 rounded bg-[#4338CA] font-display font-black text-[11px]">
                      {APP_BADGE}
                    </span>
                    <span className="font-display font-bold text-xs sm:text-sm truncate">
                      {draft.title || 'Untitled Exam'}
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-amber-300 font-mono text-[11px] font-bold">
                    {draft.durationMinutes} min left
                  </span>
                </div>

                {activePart && (
                  <>
                    <div className="portal-rubric-bar border-b px-5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
                      <div className="min-w-0">
                        <div className="font-display text-xs sm:text-sm font-bold">
                          Part {activePart.partNumber} · {activePart.title}
                        </div>
                        <p className="text-xs portal-muted">{activePart.instruction}</p>
                      </div>
                      {resolvePartAudioUrl(activePart, draft) && (
                        <audio
                          controls
                          preload="metadata"
                          src={resolvePartAudioUrl(activePart, draft)}
                          className="h-8 w-full sm:w-64"
                        />
                      )}
                    </div>

                    <div className="flex-1 min-h-0 flex overflow-hidden">
                      <PartRenderer
                        part={activePart}
                        answers={previewAnswers}
                        flagged={previewFlagged}
                        activeQuestionNumber={activeQuestion?.number ?? null}
                        onSelectAnswer={(qId, val) =>
                          setPreviewAnswers((prev) => ({ ...prev, [qId]: val }))
                        }
                        onToggleFlag={(qId) =>
                          setPreviewFlagged((prev) => ({ ...prev, [qId]: !prev[qId] }))
                        }
                        onFocusQuestion={(qNum) => {
                          const foundIdx = activePart.questions.findIndex((q) => q.number === qNum);
                          if (foundIdx >= 0) setActiveQIdx(foundIdx);
                        }}
                      />
                    </div>
                  </>
                )}

                <div className="portal-dock border-t px-3 h-11 flex items-center gap-2 overflow-x-auto shrink-0">
                  {draft.parts.map((p, idx) => {
                    const isCurrent = idx === safePartIdx;
                    return (
                      <div
                        key={`prev-dock-${idx}`}
                        className={`flex items-center gap-1 rounded-md border px-1.5 py-0.5 shrink-0 ${
                          isCurrent ? 'portal-part-group-selected' : 'border-transparent'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => selectPartAndQuestion(idx, 0)}
                          className={`text-xs font-display font-bold px-1.5 py-0.5 cursor-pointer whitespace-nowrap ${
                            isCurrent ? 'portal-tab-active' : 'portal-part-pill'
                          }`}
                        >
                          Part {p.partNumber}
                        </button>
                        {isCurrent &&
                          p.questions.map((q, qIdx) => {
                            const answered = Boolean((previewAnswers[q.id] || '').trim());
                            const isActive = qIdx === safeQIdx;
                            return (
                              <button
                                key={q.id}
                                type="button"
                                onClick={() => selectPartAndQuestion(idx, qIdx)}
                                className={`w-6 h-6 rounded border font-mono tabular-nums text-[11px] font-bold flex items-center justify-center cursor-pointer ${
                                  answered ? 'portal-subq-answered' : 'portal-subq'
                                } ${isActive ? 'portal-subq-active' : ''}`}
                              >
                                {q.number}
                              </button>
                            );
                          })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
