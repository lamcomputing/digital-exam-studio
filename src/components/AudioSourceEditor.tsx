import React, { useId, useRef } from 'react';
import { FileAudio, Link2, Loader2, Trash2, Upload } from 'lucide-react';
import {
  AUDIO_ACCEPT_ATTR,
  MAX_AUDIO_FILE_SIZE_MB,
  getAudioSourceDisplayName,
  isValidAudioUrl,
  sanitizeAudioUrl,
} from '../utils/audioHelper';

interface AudioSourceEditorProps {
  label: string;
  audioUrl?: string;
  inheritedAudioUrl?: string;
  onChangeAudioUrl: (nextUrl: string | undefined) => void;
  onUploadFile: (file: File) => Promise<void>;
  isUploading?: boolean;
  compact?: boolean;
}

export const AudioSourceEditor: React.FC<AudioSourceEditorProps> = ({
  label,
  audioUrl,
  inheritedAudioUrl,
  onChangeAudioUrl,
  onUploadFile,
  isUploading = false,
  compact = false,
}) => {
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const trimmed = (audioUrl || '').trim();
  const safeUrl = sanitizeAudioUrl(trimmed);
  const hasInvalidUrl = Boolean(trimmed) && !isValidAudioUrl(trimmed);
  const safeInherited = !safeUrl ? sanitizeAudioUrl(inheritedAudioUrl) : undefined;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onUploadFile(file);
  };

  return (
    <div
      className={`rounded-lg border border-slate-200 bg-white ${
        compact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={AUDIO_ACCEPT_ATTR}
        onChange={handleFileChange}
        className="sr-only"
        aria-label={`Tải file audio (.mp3, .m4a, .wav) cho ${label}`}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="inline-flex items-center gap-1.5 text-xs font-display font-bold text-[#14213D]"
        >
          <FileAudio className="w-3.5 h-3.5 text-[#4338CA] shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </label>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={isUploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#4338CA] hover:bg-[#3730A3] disabled:opacity-50 text-white text-[11px] font-display font-bold transition cursor-pointer whitespace-nowrap"
          >
            {isUploading ? (
              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="w-3 h-3" aria-hidden="true" />
            )}
            {isUploading ? 'Đang tải...' : 'Tải file (.mp3, .m4a, .wav)'}
          </button>

          {trimmed && (
            <button
              type="button"
              onClick={() => onChangeAudioUrl(undefined)}
              aria-label={`Xóa audio của ${label}`}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 hover:border-rose-200 hover:bg-rose-50 text-[11px] font-semibold text-slate-600 hover:text-rose-700 transition cursor-pointer"
            >
              <Trash2 className="w-3 h-3" aria-hidden="true" />
              Xóa
            </button>
          )}
        </div>
      </div>

      {/* Direct Audio URL Paste Input */}
      <div className="relative">
        <Link2
          className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <input
          id={inputId}
          type="text"
          value={audioUrl || ''}
          onChange={(e) => {
            const val = e.target.value;
            onChangeAudioUrl(val.trim() ? val : undefined);
          }}
          placeholder={`Dán link URL audio (https://...) hoặc tải file tối đa ${MAX_AUDIO_FILE_SIZE_MB}MB`}
          className={`w-full pl-8 pr-3 py-1.5 text-xs rounded-md border outline-none transition ${
            hasInvalidUrl
              ? 'border-rose-300 bg-rose-50/40 text-rose-900 focus:border-rose-500'
              : 'border-slate-200 bg-[#F8FAFC] text-[#14213D] focus:border-[#4338CA] focus:bg-white'
          }`}
        />
      </div>

      {hasInvalidUrl && (
        <p role="alert" className="text-[11px] font-semibold text-rose-600">
          Link audio phải bắt đầu bằng https://, http:// hoặc đường dẫn /uploads/... hợp lệ.
        </p>
      )}

      {safeUrl && (
        <div className="rounded-md bg-[#F8FAFC] border border-slate-200 p-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
            <span className="font-semibold text-emerald-700 truncate">
              {safeUrl.startsWith('/uploads/') ? 'File audio trên server:' : 'Link audio trực tiếp:'}{' '}
              <span className="font-mono font-normal text-slate-600">
                {getAudioSourceDisplayName(safeUrl)}
              </span>
            </span>
          </div>
          <audio
            controls
            preload="metadata"
            src={safeUrl}
            className="w-full h-9"
          />
        </div>
      )}

      {!safeUrl && safeInherited && (
        <div className="rounded-md bg-indigo-50/50 border border-indigo-200/80 p-2 space-y-1.5">
          <div className="text-[11px] font-semibold text-[#4338CA]">
            Đang dùng Audio chung của cả đề ({getAudioSourceDisplayName(safeInherited)})
          </div>
          <audio
            controls
            preload="metadata"
            src={safeInherited}
            className="w-full h-8"
          />
        </div>
      )}
    </div>
  );
};
