import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  FileText,
  Loader2,
  Play,
  Sparkles,
  Square,
  Volume2,
} from 'lucide-react';
import { detectWebSpeechSupport, sanitizeAudioUrl } from '../utils/audioHelper';
import { generateGeminiTtsAudio } from '../services/portalApi';

interface ListeningAudioBarProps {
  examId: string;
  partNumber: number;
  nativeAudioUrl?: string;
  audioScript?: string;
  audioVolume: number;
  onVolumeChange: (nextVolume: number) => void;
  playsUsed: number;
  onIncrementPlays: () => void;
  stopSignal: number;
  onOpenScriptModal: () => void;
  onBannerChange?: (banner: {
    tone: 'amber' | 'indigo';
    message: string;
    showScriptButton: boolean;
  } | null) => void;
}

export const ListeningAudioBar: React.FC<ListeningAudioBarProps> = ({
  examId,
  partNumber,
  nativeAudioUrl,
  audioScript,
  audioVolume,
  onVolumeChange,
  playsUsed,
  onIncrementPlays,
  stopSignal,
  onOpenScriptModal,
  onBannerChange,
}) => {
  const safeNativeUrl = sanitizeAudioUrl(nativeAudioUrl);
  const hasScript = Boolean((audioScript || '').trim());

  const [geminiAudioByPart, setGeminiAudioByPart] = useState<Record<number, string>>({});
  const [isLoadingGemini, setIsLoadingGemini] = useState(false);
  const [isPlayingSpeech, setIsPlayingSpeech] = useState(false);
  const [nativeAudioFailed, setNativeAudioFailed] = useState(false);
  const [fallbackActive, setFallbackActive] = useState(false);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const watchdogRef = useRef<number | null>(null);
  const speechStartedRef = useRef(false);
  const countedPlayForSrcRef = useRef<string | null>(null);

  const geminiUrl = geminiAudioByPart[partNumber];
  const activeMediaUrl = !nativeAudioFailed && safeNativeUrl ? safeNativeUrl : geminiUrl;
  const isUsingGeminiAudio = Boolean(!safeNativeUrl || nativeAudioFailed) && Boolean(geminiUrl);

  const clearWatchdog = () => {
    if (watchdogRef.current !== null) {
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
  };

  const stopAllPlayback = () => {
    clearWatchdog();
    speechStartedRef.current = false;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser speech errors on teardown
      }
    }
    if (audioElRef.current) {
      try {
        audioElRef.current.pause();
      } catch {
        // Ignore pause error
      }
    }
    setIsPlayingSpeech(false);
  };

  // Stop playback and reset transient per-part error flags when part changes or stopSignal increments
  useEffect(() => {
    stopAllPlayback();
    setNativeAudioFailed(false);
    setFallbackActive(false);
    setIsLoadingGemini(false);
    countedPlayForSrcRef.current = null;
    onBannerChange?.(null);
  }, [partNumber, stopSignal, safeNativeUrl]);

  useEffect(() => {
    return () => {
      stopAllPlayback();
    };
  }, []);

  // Sync HTML5 <audio> volume with slider
  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.volume = Math.max(0, Math.min(1, audioVolume));
    }
  }, [audioVolume, activeMediaUrl]);

  const triggerGeminiFallback = async (reasonPrefix: string) => {
    stopAllPlayback();
    setFallbackActive(true);

    if (!hasScript) {
      onBannerChange?.({
        tone: 'amber',
        message: `${reasonPrefix} Part này chưa có kịch bản lời thoại dự phòng.`,
        showScriptButton: false,
      });
      return;
    }

    // Reuse cached Gemini WAV URL for this part if already generated
    if (geminiAudioByPart[partNumber]) {
      onBannerChange?.({
        tone: 'indigo',
        message: 'Đã chuyển sang giọng đọc AI (Gemini). Nhấn nút phát bên trên hoặc mở Audio Script.',
        showScriptButton: true,
      });
      return;
    }

    setIsLoadingGemini(true);
    onBannerChange?.({
      tone: 'indigo',
      message: `${reasonPrefix} Đang tự động tạo giọng đọc AI từ Gemini...`,
      showScriptButton: true,
    });

    try {
      const res = await generateGeminiTtsAudio({ examId, partNumber });
      setGeminiAudioByPart((prev) => ({ ...prev, [partNumber]: res.url }));
      setIsLoadingGemini(false);
      onBannerChange?.({
        tone: 'indigo',
        message:
          'Đã tạo giọng đọc AI (Gemini) thành công. Nhấn nút ▶ trên trình phát Audio (hoặc mở Audio Script nếu cần).',
        showScriptButton: true,
      });

      // Attempt immediate playback; mobile Safari may require a direct tap on <audio>, which is gracefully handled
      window.requestAnimationFrame(() => {
        const el = audioElRef.current;
        if (el) {
          el.volume = Math.max(0, Math.min(1, audioVolume));
          void el.play().catch(() => {
            // Expected on iOS Safari when gesture elapsed during network fetch; native controls are visible
          });
        }
      });
    } catch (err: unknown) {
      setIsLoadingGemini(false);
      const msg =
        err instanceof Error
          ? err.message
          : 'Không thể tạo giọng đọc AI từ Gemini. Vui lòng mở Audio Script để tiếp tục làm bài.';
      onBannerChange?.({
        tone: 'amber',
        message: msg,
        showScriptButton: true,
      });
    }
  };

  const handlePlayWebSpeech = () => {
    if (!hasScript) return;
    if (playsUsed >= 2) {
      onBannerChange?.({
        tone: 'amber',
        message: 'Bạn đã sử dụng hết tối đa 2 lần nghe cho Part này theo chuẩn kỳ thi.',
        showScriptButton: fallbackActive,
      });
      return;
    }

    const support = detectWebSpeechSupport();
    if (!support.supported) {
      void triggerGeminiFallback(
        support.reason || 'Thiết bị không hỗ trợ Web Speech API.'
      );
      return;
    }

    onBannerChange?.(null);
    stopAllPlayback();

    try {
      const utter = new SpeechSynthesisUtterance(audioScript || '');
      utter.lang = 'en-GB';
      utter.rate = 0.92;
      utter.volume = audioVolume;

      utter.onstart = () => {
        speechStartedRef.current = true;
        clearWatchdog();
      };

      utter.onend = () => {
        clearWatchdog();
        setIsPlayingSpeech(false);
      };

      utter.onerror = (ev) => {
        clearWatchdog();
        setIsPlayingSpeech(false);
        const errCode = (ev as SpeechSynthesisErrorEvent | undefined)?.error;
        if (errCode === 'canceled' || errCode === 'interrupted') {
          return;
        }
        void triggerGeminiFallback(
          'Giọng đọc trình duyệt gặp lỗi trên thiết bị này.'
        );
      };

      onIncrementPlays();
      setIsPlayingSpeech(true);
      window.speechSynthesis.speak(utter);

      // Watchdog prevents hanging silently on iOS Safari / Android WebViews where speak() never starts
      const timeoutMs = support.isMobile ? 1600 : 2400;
      watchdogRef.current = window.setTimeout(() => {
        if (!speechStartedRef.current) {
          void triggerGeminiFallback(
            'Trình duyệt di động không phản hồi giọng đọc hệ thống.'
          );
        }
      }, timeoutMs);
    } catch {
      void triggerGeminiFallback('Không thể khởi chạy giọng đọc trình duyệt trên thiết bị này.');
    }
  };

  if (!safeNativeUrl && !hasScript) {
    return null;
  }

  // Case 1: Native HTML5 <audio> player (uploaded file, pasted direct URL, or Gemini generated WAV)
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
              if (hasScript) {
                void triggerGeminiFallback('Không thể phát file audio gốc.');
              } else {
                onBannerChange?.({
                  tone: 'amber',
                  message:
                    'Không thể phát file audio từ đường dẫn đã cấu hình. Vui lòng kiểm tra lại kết nối hoặc báo quản trị viên.',
                  showScriptButton: false,
                });
              }
            } else {
              onBannerChange?.({
                tone: 'amber',
                message: 'Không thể phát file giọng đọc AI trên trình duyệt này. Vui lòng mở Audio Script để làm bài.',
                showScriptButton: hasScript,
              });
            }
          }}
          className="h-8 flex-1 min-w-[200px] sm:w-64 max-w-full"
        />

        {isUsingGeminiAudio && hasScript && (
          <button
            type="button"
            onClick={onOpenScriptModal}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-semibold text-slate-100 whitespace-nowrap cursor-pointer"
          >
            <FileText className="w-3 h-3" aria-hidden="true" />
            Script
          </button>
        )}
      </div>
    );
  }

  // Case 2: No native audio file yet -> Web Speech API with automatic Gemini TTS + Script fallback
  return (
    <div
      data-testid="listening-tts-audio-bar"
      className="flex flex-wrap items-center gap-1.5 bg-[#14213D] text-white px-2.5 py-1 rounded-md border border-slate-700 shrink-0"
    >
      {isLoadingGemini ? (
        <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-indigo-600/80 text-[11px] font-display font-bold whitespace-nowrap">
          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
          Đang tạo giọng AI...
        </span>
      ) : !isPlayingSpeech ? (
        <button
          type="button"
          data-testid="listening-play-btn"
          disabled={playsUsed >= 2}
          onClick={handlePlayWebSpeech}
          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-teal-600 hover:bg-teal-500 disabled:bg-slate-700 disabled:text-slate-400 text-[11px] font-display font-bold transition whitespace-nowrap cursor-pointer"
        >
          <Play className="w-3 h-3" aria-hidden="true" />
          <span>Nghe ({playsUsed}/2)</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={stopAllPlayback}
          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-[11px] font-display font-bold transition whitespace-nowrap cursor-pointer"
        >
          <Square className="w-3 h-3" aria-hidden="true" />
          <span>Dừng ({playsUsed}/2)</span>
        </button>
      )}

      {!isLoadingGemini && hasScript && (
        <button
          type="button"
          data-testid="listening-gemini-voice-btn"
          onClick={() => void triggerGeminiFallback('Chuyển sang giọng đọc AI:')}
          title="Dùng giọng đọc AI từ Gemini (ổn định trên iOS/Android)"
          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-600/90 hover:bg-indigo-500 text-[11px] font-semibold text-white transition whitespace-nowrap cursor-pointer"
        >
          <Sparkles className="w-3 h-3" aria-hidden="true" />
          <span className="hidden sm:inline">Giọng AI</span>
        </button>
      )}

      {fallbackActive && hasScript && (
        <button
          type="button"
          data-testid="listening-open-script-inline-btn"
          onClick={onOpenScriptModal}
          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-display font-bold transition whitespace-nowrap cursor-pointer"
        >
          <FileText className="w-3 h-3" aria-hidden="true" />
          <span>Mở Script</span>
        </button>
      )}

      {nativeAudioFailed && !hasScript && (
        <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
          <AlertTriangle className="w-3 h-3" aria-hidden="true" />
          Lỗi audio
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
