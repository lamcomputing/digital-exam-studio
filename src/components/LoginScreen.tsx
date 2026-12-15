import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { APP_BADGE, APP_FULL_TITLE, DISCLAIMER_TEXT } from '../config/brand';

interface LoginScreenProps {
  initialName: string;
  examCount: number;
  adminEnabled: boolean | null;
  loadError?: string;
  onEnterGuest: (name: string) => void;
  onLoginAdmin: (name: string, password: string) => Promise<void>;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  initialName,
  examCount,
  adminEnabled,
  loadError,
  onEnterGuest,
  onLoginAdmin,
}) => {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState('');

  const [showAdminForm, setShowAdminForm] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [adminError, setAdminError] = useState('');
  const [isLoggingInAdmin, setIsLoggingInAdmin] = useState(false);

  const handleGuestSubmit = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Vui lòng nhập họ tên trước khi tiếp tục.');
      return;
    }
    setError('');
    onEnterGuest(trimmed);
  };

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Vui lòng nhập họ tên quản trị viên trước khi tiếp tục.');
      return;
    }
    if (!adminPassword) {
      setAdminError('Vui lòng nhập mật khẩu quản trị.');
      return;
    }
    setError('');
    setAdminError('');
    setIsLoggingInAdmin(true);
    try {
      await onLoginAdmin(trimmedName, adminPassword);
      setAdminPassword('');
    } catch (err: unknown) {
      setAdminError(err instanceof Error ? err.message : 'Đăng nhập quản trị thất bại.');
    } finally {
      setIsLoggingInAdmin(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#F4F6F9] text-[#14213D] flex flex-col">
      <div className="portal-ribbon shrink-0" />

      {/* Slim Portal Header */}
      <header className="bg-[#14213D] text-white h-11 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-6 h-6 rounded bg-[#4338CA] flex items-center justify-center font-display font-black text-[11px] shrink-0">
            {APP_BADGE}
          </div>
          <span className="font-display font-bold text-sm tracking-tight truncate">
            {APP_FULL_TITLE}
          </span>
        </div>
        <span className="font-mono tabular-nums text-[11px] text-slate-300 whitespace-nowrap">
          {examCount} đề luyện tập
        </span>
      </header>

      {/* Calm Centered Minimalist Entry Card */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-white border border-[#D5DDE7] rounded-xl p-6 sm:p-7 portal-card space-y-6">
          <div className="space-y-1">
            <h1 className="font-display text-xl sm:text-2xl font-black tracking-tight text-[#14213D]">
              Vào luyện tập
            </h1>
            <p className="text-xs text-[#52627A]">
              Nhập họ tên để trải nghiệm làm bài thi trực tuyến hoặc mở cổng quản trị đề thi.
            </p>
          </div>

          {loadError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2.5 text-xs text-rose-800"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" aria-hidden="true" />
              <span>{loadError}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="portal-user-name"
              className="block text-xs font-bold text-[#334155]"
            >
              Họ tên thí sinh / Quản trị viên
            </label>
            <div className="relative">
              <UserRound
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="portal-user-name"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (error) setError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !showAdminForm) handleGuestSubmit();
                }}
                placeholder="Ví dụ: Nguyễn Minh Anh"
                className="w-full pl-9 pr-3.5 py-2.5 text-sm border border-[#B8C4D4] rounded-lg bg-white text-[#14213D] outline-none focus:border-[#4338CA] focus:ring-2 focus:ring-[#4338CA]/15 transition"
              />
            </div>
            {error && (
              <p role="alert" className="text-xs font-semibold text-rose-600">
                {error}
              </p>
            )}
          </div>

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={handleGuestSubmit}
              className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-[#4338CA] hover:bg-[#3730A3] text-white transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5 text-left">
                <BookOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="font-display font-bold text-sm">Vào luyện tập (Thí sinh)</span>
              </div>
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>

            {adminEnabled === false ? (
              <div
                data-testid="admin-disabled-notice"
                className="rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-3 text-xs text-amber-950 space-y-1"
              >
                <div className="flex items-center gap-1.5 font-display font-bold text-amber-900">
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                  <span>Cổng quản trị đang tắt</span>
                </div>
                <p className="leading-relaxed text-amber-900/90">
                  Máy chủ chưa cấu hình secret <code className="font-mono font-bold">ADMIN_PASSWORD</code>.
                  Vui lòng thiết lập <code className="font-mono font-bold">ADMIN_PASSWORD</code> và{' '}
                  <code className="font-mono font-bold">SESSION_SECRET</code> trong phần Secrets rồi khởi động lại máy chủ để bật cổng quản trị.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={adminEnabled === null}
                  onClick={() => {
                    setShowAdminForm((v) => !v);
                    setAdminError('');
                  }}
                  aria-expanded={showAdminForm}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-[#F8FAFC] hover:bg-slate-100 disabled:opacity-50 border border-[#CBD5E1] text-[#14213D] transition cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 text-left">
                    <ShieldCheck className="w-4 h-4 text-[#0F766E] shrink-0" aria-hidden="true" />
                    <span className="font-display font-bold text-sm">Quản trị đề thi (Admin)</span>
                  </div>
                  <ArrowRight
                    className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                      showAdminForm ? 'rotate-90' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {showAdminForm && (
                  <form
                    onSubmit={handleAdminSubmit}
                    data-testid="admin-login-form"
                    className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5 space-y-3"
                  >
                    <div className="space-y-1">
                      <label
                        htmlFor="portal-admin-password"
                        className="block text-xs font-bold text-[#334155]"
                      >
                        Mật khẩu quản trị
                      </label>
                      <div className="relative">
                        <Lock
                          className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="portal-admin-password"
                          type="password"
                          autoComplete="current-password"
                          autoFocus
                          value={adminPassword}
                          onChange={(e) => {
                            setAdminPassword(e.target.value);
                            if (adminError) setAdminError('');
                          }}
                          placeholder="Nhập mật khẩu quản trị..."
                          className="w-full pl-9 pr-3 py-2 text-sm border border-[#B8C4D4] rounded-lg bg-white text-[#14213D] outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/15 transition"
                        />
                      </div>
                    </div>

                    {adminError && (
                      <p role="alert" className="text-xs font-semibold text-rose-600">
                        {adminError}
                      </p>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowAdminForm(false);
                          setAdminPassword('');
                          setAdminError('');
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 cursor-pointer"
                      >
                        Hủy
                      </button>
                      <button
                        type="submit"
                        disabled={isLoggingInAdmin}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-50 text-white text-xs font-display font-bold cursor-pointer"
                      >
                        {isLoggingInAdmin && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        )}
                        Đăng nhập Admin
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      </main>

      <footer className="border-t border-[#D5DDE7] bg-white px-4 py-3 text-center text-[11px] text-[#52627A]">
        {DISCLAIMER_TEXT}
      </footer>
    </div>
  );
};
