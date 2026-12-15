import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Eraser, Highlighter, StickyNote } from 'lucide-react';

interface SplitPaneProps {
  leftKey: string;
  leftContent: React.ReactNode;
  rightContent: React.ReactNode;
  highlightEnabled?: boolean;
  initialRatio?: number;
  mobileLayout?: 'stacked' | 'tabs';
  mobileLeftLabel?: string;
  mobileRightLabel?: string;
  onAddSelectionNote?: (quotedText: string) => void;
}

interface FloatingAdderState {
  top: number;
  left: number;
  selectedText: string;
}

/**
 * Minimalist split-pane workspace:
 * - Desktop (lg+): Authentic 50%–50% resizable side-by-side split screen with floating Highlight/Note popover.
 * - Mobile (<lg): Either unified single-scroll stacked view (for short Part 1 notices so question + answers fit
 *   on one screen) or a clean 2-tab switcher (Bài đọc | Câu hỏi) so reading & answering each get 100% viewport height.
 */
export const SplitPane: React.FC<SplitPaneProps> = ({
  leftKey,
  leftContent,
  rightContent,
  highlightEnabled = true,
  initialRatio = 50,
  mobileLayout = 'tabs',
  mobileLeftLabel = 'Đề bài',
  mobileRightLabel = 'Câu hỏi',
  onAddSelectionNote,
}) => {
  const [splitRatio, setSplitRatio] = useState(initialRatio);
  const [isDragging, setIsDragging] = useState(false);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [mobilePane, setMobilePane] = useState<'left' | 'right'>('left');
  const [hasHighlights, setHasHighlights] = useState(false);
  const [floatingAdder, setFloatingAdder] = useState<FloatingAdderState | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const leftPaneRef = useRef<HTMLElement>(null);
  const leftBodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const handleMouseMove = useCallback((e: MouseEvent) => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0) return;
    const rawPct = ((e.clientX - rect.left) / rect.width) * 100;
    const clamped = Math.max(28, Math.min(72, Math.round(rawPct)));
    setSplitRatio(clamped);
  }, []);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
  }, []);

  useEffect(() => {
    if (!isDragging) return;
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, handleMouseMove, handleMouseUp]);

  useEffect(() => {
    setFloatingAdder(null);
    setHasHighlights(false);
    setMobilePane('left');
  }, [leftKey]);

  const syncHighlightCount = () => {
    const container = leftBodyRef.current;
    if (!container) return;
    setHasHighlights(container.querySelectorAll('mark.portal-hl').length > 0);
  };

  const updateFloatingAdder = () => {
    if (!highlightEnabled) return;
    const sel = window.getSelection();
    const bodyEl = leftBodyRef.current;
    const paneEl = leftPaneRef.current;
    if (!sel || sel.isCollapsed || !bodyEl || !paneEl) {
      setFloatingAdder(null);
      return;
    }
    const text = sel.toString().trim();
    if (!text) {
      setFloatingAdder(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!bodyEl.contains(range.commonAncestorContainer)) {
      setFloatingAdder(null);
      return;
    }

    const rangeRect = range.getBoundingClientRect();
    const paneRect = paneEl.getBoundingClientRect();
    const top = Math.max(8, rangeRect.top - paneRect.top - 40);
    const left = Math.min(
      Math.max(12, rangeRect.left - paneRect.left + rangeRect.width / 2 - 74),
      Math.max(12, paneRect.width - 165)
    );
    setFloatingAdder({ top, left, selectedText: text });
  };

  const applyHighlight = () => {
    const sel = window.getSelection();
    const container = leftBodyRef.current;
    if (!sel || sel.isCollapsed || !container) return;

    const range = sel.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) return;

    const ancestorEl =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as HTMLElement)
        : range.commonAncestorContainer.parentElement;

    const existingMark = ancestorEl?.closest('mark.portal-hl');
    if (existingMark && existingMark.parentNode) {
      const textNode = document.createTextNode(existingMark.textContent || '');
      existingMark.parentNode.replaceChild(textNode, existingMark);
      sel.removeAllRanges();
      setFloatingAdder(null);
      syncHighlightCount();
      return;
    }

    try {
      const mark = document.createElement('mark');
      mark.className = 'portal-hl';
      mark.title = 'Nhấn vào để xóa tô vàng';
      range.surroundContents(mark);
    } catch {
      const fragment = range.extractContents();
      const mark = document.createElement('mark');
      mark.className = 'portal-hl';
      mark.title = 'Nhấn vào để xóa tô vàng';
      mark.appendChild(fragment);
      range.insertNode(mark);
    }
    sel.removeAllRanges();
    setFloatingAdder(null);
    syncHighlightCount();
  };

  const handleFloatingNote = () => {
    if (!floatingAdder) return;
    const quoted = floatingAdder.selectedText;
    applyHighlight();
    if (onAddSelectionNote) {
      onAddSelectionNote(quoted);
    }
  };

  const clearAllHighlights = () => {
    const container = leftBodyRef.current;
    if (!container) return;
    const marks = container.querySelectorAll('mark.portal-hl');
    marks.forEach((mark) => {
      const text = document.createTextNode(mark.textContent || '');
      mark.parentNode?.replaceChild(text, mark);
    });
    setFloatingAdder(null);
    setHasHighlights(false);
  };

  const handleLeftClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.tagName === 'MARK' && target.classList.contains('portal-hl')) {
      const text = document.createTextNode(target.textContent || '');
      target.parentNode?.replaceChild(text, target);
      setFloatingAdder(null);
      syncHighlightCount();
    }
  };

  const showMobileTabs = !isDesktop && mobileLayout === 'tabs';
  const showLeft = isDesktop || mobileLayout === 'stacked' || mobilePane === 'left';
  const showRight = isDesktop || mobileLayout === 'stacked' || mobilePane === 'right';

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden portal-surface">
      {/* Compact Mobile Switcher ONLY for Long-Passage Split Parts (<lg) */}
      {showMobileTabs && (
        <div
          role="tablist"
          aria-label="Chuyển giữa đề bài và câu hỏi"
          className="grid grid-cols-2 border-b portal-subtle shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'left'}
            onClick={() => setMobilePane('left')}
            className={`py-2 text-xs font-display font-bold border-b-2 transition cursor-pointer ${
              mobilePane === 'left'
                ? 'border-[#4338CA] text-[#4338CA] portal-surface'
                : 'border-transparent portal-muted'
            }`}
          >
            {mobileLeftLabel}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'right'}
            onClick={() => setMobilePane('right')}
            className={`py-2 text-xs font-display font-bold border-b-2 transition cursor-pointer ${
              mobilePane === 'right'
                ? 'border-[#4338CA] text-[#4338CA] portal-surface'
                : 'border-transparent portal-muted'
            }`}
          >
            {mobileRightLabel}
          </button>
        </div>
      )}

      {/* Workspace Body: Unified single-scroll on mobile stacked; 50/50 split on desktop */}
      <div
        ref={containerRef}
        data-testid="portal-split-container"
        className={`flex flex-1 min-h-0 select-auto portal-surface ${
          isDesktop
            ? 'flex-row items-stretch overflow-hidden'
            : mobileLayout === 'stacked'
              ? 'flex-col overflow-y-auto'
              : 'flex-col overflow-hidden'
        }`}
      >
        {/* Left Pane: Stimulus Region */}
        {showLeft && (
          <section
            ref={leftPaneRef}
            aria-label="Stimulus — Vùng đề bài và bài đọc"
            style={isDesktop ? { flexBasis: `${splitRatio}%` } : undefined}
            className={`relative portal-surface flex flex-col ${
              isDesktop
                ? 'min-h-0 max-h-full overflow-hidden shrink-0 grow-0'
                : mobileLayout === 'stacked'
                  ? 'shrink-0'
                  : 'flex-1 min-h-0 overflow-hidden'
            }`}
          >
            {/* Subtle clear-highlight chip ONLY when user actually highlighted text */}
            {highlightEnabled && hasHighlights && (
              <div className="absolute top-2.5 right-4 z-20">
                <button
                  type="button"
                  onClick={clearAllHighlights}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border portal-option text-[11px] font-semibold shadow-xs cursor-pointer"
                  title="Xóa tất cả tô vàng"
                >
                  <Eraser className="w-3 h-3" aria-hidden="true" />
                  Xóa tô
                </button>
              </div>
            )}

            {/* Floating Selection Popover (appears only on text highlight) */}
            {floatingAdder && (
              <div
                role="toolbar"
                aria-label="Công cụ ghi chú văn bản đang chọn"
                style={{ top: floatingAdder.top, left: floatingAdder.left }}
                className="absolute z-30 flex items-center bg-[#14213D] text-white rounded-md shadow-xl border border-slate-700 overflow-hidden text-xs font-display font-bold"
              >
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyHighlight();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 hover:bg-amber-400 hover:text-slate-950 transition cursor-pointer whitespace-nowrap"
                >
                  <Highlighter className="w-3.5 h-3.5" aria-hidden="true" />
                  Highlight
                </button>
                {onAddSelectionNote && (
                  <>
                    <span className="w-px h-4 bg-slate-600" aria-hidden="true" />
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleFloatingNote();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 hover:bg-[#4338CA] transition cursor-pointer whitespace-nowrap"
                    >
                      <StickyNote className="w-3.5 h-3.5" aria-hidden="true" />
                      Note
                    </button>
                  </>
                )}
              </div>
            )}

            <div
              key={leftKey}
              ref={leftBodyRef}
              onClick={handleLeftClick}
              onMouseUp={updateFloatingAdder}
              onKeyUp={updateFloatingAdder}
              className={
                isDesktop || mobileLayout === 'tabs'
                  ? 'flex-1 overflow-y-auto px-4 sm:px-7 py-4 sm:py-6'
                  : 'px-3.5 pt-3 pb-2'
              }
            >
              {leftContent}
            </div>
          </section>
        )}

        {/* Vertical Resize Divider (Desktop Only) */}
        {isDesktop && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Kéo để thay đổi kích thước khung trái và phải"
            aria-valuenow={splitRatio}
            aria-valuemin={28}
            aria-valuemax={72}
            tabIndex={0}
            onMouseDown={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') setSplitRatio((r) => Math.max(28, r - 4));
              if (e.key === 'ArrowRight') setSplitRatio((r) => Math.min(72, r + 4));
            }}
            className="flex items-center justify-center w-3 cursor-col-resize select-none shrink-0 relative focus-visible:outline-none portal-subtle border-x"
            title="Kéo để thay đổi kích thước hai khung"
          >
            <div
              data-dragging={isDragging ? 'true' : 'false'}
              className="portal-resize-btn absolute z-10 flex items-center justify-center w-7 h-7 rounded-full border shadow-sm"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
            </div>
          </div>
        )}

        {/* Right Pane: Questions Region */}
        {showRight && (
          <section
            aria-label="Vùng câu hỏi và trả lời"
            style={isDesktop ? { flexBasis: `${100 - splitRatio}%` } : undefined}
            className={`portal-surface ${
              isDesktop || mobileLayout === 'tabs'
                ? 'flex-1 min-h-0 overflow-y-auto px-4 sm:px-7 py-4 sm:py-6'
                : 'px-3.5 pt-2 pb-4 border-t border-slate-200/70'
            }`}
          >
            {rightContent}
          </section>
        )}
      </div>
    </div>
  );
};
