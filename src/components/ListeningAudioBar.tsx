import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Play, Sparkles, Volume2 } from 'lucide-react';
import { sanitizeAudioUrl } from '../utils/audioHelper';
import { generateGeminiTtsAudio } from '../services/portalApi';

interface ListeningAudioBarProps {
  examId: string;
  partNumber: number;
  nativeAudioUrl?: string;
  hasAudio: boolean;
  audioVolume: number;
  onVolumeChange: (nextVolume: number) => void;
  playsUsed: number;
  onIncrementPlays: () => void;
  stopSignal: number;
  onBannerChange?: (
    banner: {
      tone: 'amber' | 'indigo';
      message: string;
    } | null
  ) => void;
}

export const ListeningAudioBar: React.FC<ListeningAudioBarProps> = ({
  examId,
  partNumber,
  nativeAudioUrl,
  hasAudio,
  audioVolume,
  onVolumeChange,
  playsUsed,
  onIncrementPlays,
  stopSignal,
  onBannerChange,
}) => {
  const safeNativeUrl = sanitizeAudioUrl(nativeAudioUrl);

  const [geminiAudioByPart, setGeminiAudioByPart] = useState<Record<number, string>>({});
  const [isLoadingTts, setIsLoadingTts] = useState(false);
  const [nativeAudioFailed, setNativeAudioFailed] = useState(false);
  const [ttsFailed, setTtsFailed] = useState(false);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const countedPlayForSrcRef = useRef<string | null>(null);

  const geminiUrl = geminiAudioByPart[partNumber];
  const activeMediaUrl = !nativeAudioFailed && safeNativeUrl ? safeNativeUrl : geminiUrl;
  const isUsingGeminiAudio = Boolean(!safeNativeUrl || nativeAudioFailed) && Boolean(geminiUrl);

  const stopAudioElement = () => {
    if (audioElRef.current) {
      try {
        audioElRef.current.pause();
      } catch {
        // Ignore pause error
      }
    }
  };

  useEffect(() => {
    stopAudioElement();
    setNativeAudioFailed(false);
    setTtsFailed(false);
    setIsLoadingTts(false);
    countedPlayForSrcRef.current = null;
    onBannerChange?.(null);
  }, [partNumber, stopSignal, safeNativeUrl]);

  useEffect(() => {
    return () => {
      stopAudioElement();
    };
  }, []);

  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.volume = Math.max(0, Math.min(1, audioVolume));
    }
  }, [audioVolume, activeMediaUrl]);

  const requestServerTts = async (reasonPrefix?: string) => {
    stopAudioElement();
    if (!hasAudio) {
      setTtsFailed(true);
      onBannerChange?.({
        tone: 'amber',
        message: 'Phần nghe này chưa có tệp âm thanh gốc và không thể tạo giọng đọc.',
      });
      return;
    }

    if (geminiAudioByPart[partNumber]) {
      onBannerChange?.(null);
      return;
    }

    setIsLoadingTts(true);
    setTtsFailed(false);
    onBannerChange?.({
      tone: 'indigo',
      message: reasonPrefix
        ? `${reasonPrefix} Đang tạo tệp âm thanh từ máy chủ...`
        : 'Đang tải âm thanh phần nghe từ máy chủ...',
    });

    try {
      const res = await generateGeminiTtsAudio({ examId, partNumber });
      setGeminiAudioByPart((prev) => ({ ...prev, [partNumber]: res.url }));
      setIsLoadingTts(false);
      onBannerChange?.(null);

      window.requestAnimationFrame(() => {
        const el = audioElRef.current;
        if (el) {
          el.volume = Math.max(0, Math.min(1, audioVolume));
          void el.play().catch(() => {
            // Mobile Safari may require tapping the native <audio> play button directly
          });
        }
      });
    } catch (err: unknown) {
      setIsLoadingTts(false);
      setTtsFailed(true);
      const msg =
        err instanceof Error
          ? err.message
          : 'Không có tệp âm thanh gốc và không thể tạo giọng đọc cho phần nghe này. Vui lòng báo giám thị.';
      onBannerChange?.({
        tone: 'amber',
        message: msg,
      });
    }
  };

  // Case 1: Native HTML5 <audio> player (uploaded file, direct URL, or server-generated TTS WAV)
  if (activeMediaUrl) {
    return (
      <div
        data-testid="listening-native-audio-bar"
        className="flex flex-wrap items-center gap-2 bg-[#14213D] text-white px-2.5 py-1.5 rounded-md border border-slate-700 w-full sm:w-auto max-w-full"
      >
        <div className="flex items-center gap-1.5 shrink-0">
          {isUsingGeminiAudio ? (
            <Sparkles className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
          ) : (
            <Volume2 className="w-3.5 h-3.5 text-teal-400" aria-hidden="true" />
          )}
          <span className="text-[11px] font-display font-bold whitespace-nowrap">
            {isUsingGeminiAudio ? 'Giọng AI' : 'Audio'}
          </span>
        </div>

        <audio
          ref={audioElRef}
          data-testid="listening-audio-element"
          controls
          preload="metadata"
          controlsList="nodownload"
          src={activeMediaUrl}
          onPlay={() => {
            if (countedPlayForSrcRef.current !== activeMediaUrl) {
              countedPlayForSrcRef.current = activeMediaUrl;
              onIncrementPlays();
            }
          }}
          onEnded={() => {
            countedPlayForSrcRef.current = null;
          }}
          onError={() => {
            if (!isUsingGeminiAudio) {
              setNativeAudioFailed(true);
              if (hasAudio) {
                void requestServerTts('Không thể phát tệp âm thanh gốc.');
              } else {
                onBannerChange?.({
                  tone: 'amber',
                  message:
                    'Không thể phát tệp âm thanh đã cấu hình cho phần nghe này. Vui lòng kiểm tra kết nối hoặc báo giám thị.',
                });
              }
            } else {
              setTtsFailed(true);
              onBannerChange?.({
                tone: 'amber',
                message:
                  'Không thể phát tệp giọng đọc cho phần nghe này trên trình duyệt hiện tại. Vui lòng báo giám thị.',
              });
            }
          }}
          className="h-8 flex-1 min-w-[200px] sm:w-64 max-w-full"
        />
      </div>
    );
  }

  // Case 2: No native audio file and no server audio available
  if (!safeNativeUrl && !hasAudio) {
    return (
      <div
        data-testid="listening-audio-unavailable"
        className="inline-flex items-center gap-1.5 bg-amber-100 text-amber-950 px-2.5 py-1.5 rounded-md border border-amber-300 text-xs font-semibold shrink-0"
      >
        <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
        <span>Phần nghe này chưa có âm thanh khả dụng.</span>
      </div>
    );
  }

  // Case 3: Server-side TTS available -> fetch WAV via POST /api/tts (script stays strictly on server)
  return (
    <div
      data-testid="listening-tts-audio-bar"
      className="flex flex-wrap items-center gap-1.5 bg-[#14213D] text-white px-2.5 py-1 rounded-md border border-slate-700 shrink-0"
    >
      {isLoadingTts ? (
        <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-indigo-600/80 text-[11px] font-display font-bold whitespace-nowrap">
          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
          Đang tải âm thanh...
        </span>
      ) : (
        <button
          type="button"
          data-testid="listening-play-btn"
          disabled={playsUsed >= 2}
          onClick={() => void requestServerTts()}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-teal-600 hover:bg-teal-500 disabled:bg-slate-700 disabled:text-slate-400 text-[11px] font-display font-bold transition whitespace-nowrap cursor-pointer"
        >
          <Play className="w-3 h-3" aria-hidden="true" />
          <span>{ttsFailed ? 'Thử tải lại Audio' : `Nghe Audio (${playsUsed}/2)`}</span>
        </button>
      )}

      {ttsFailed && (
        <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
          <AlertTriangle className="w-3 h-3" aria-hidden="true" />
          Không tạo được giọng đọc
        </span>
      )}

      <label className="hidden sm:flex items-center gap-1.5 text-[11px] text-slate-200 whitespace-nowrap pl-0.5">
        <Volume2 className="w-3.5 h-3.5 text-indigo-400" aria-hidden="true" />
        <span className="sr-only">Âm lượng</span>
        <input
          type="range"
          min="0.1"
          max="1"
          step="0.05"
          value={audioVolume}
          onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
          className="w-16 accent-indigo-400"
        />
      </label>
    </div>
  );
};
