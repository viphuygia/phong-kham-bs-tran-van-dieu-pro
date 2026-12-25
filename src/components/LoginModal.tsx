import React, { useState, useEffect, useRef } from 'react';
import {
  ShieldCheck,
  Stethoscope,
  Lock,
  Mail,
  UserCheck,
  AlertCircle,
  KeyRound,
  ArrowRight,
  ShieldAlert,
  Eye,
  EyeOff,
  Smartphone,
  Database,
  Scale,
  Camera,
  CheckCircle2,
} from 'lucide-react';
import { loginAdmin, loginGoogle } from '../utils/authClient';
import { ClinicUser } from '../types/auth';

interface LoginModalProps {
  onLoginSuccess: (user: ClinicUser) => void;
  onPendingApproval: (user: ClinicUser) => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({
  onLoginSuccess,
  onPendingApproval,
}) => {
  const hasRealGoogleClientId = Boolean(
    (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID &&
      !String((import.meta as any).env?.VITE_GOOGLE_CLIENT_ID).includes('dummy')
  );
  const [tab, setTab] = useState<'admin' | 'google'>('admin');

  // Password login state (Master Admin & Approved Staff)
  const [adminUser, setAdminUser] = useState('');
  const [adminPass, setAdminPass] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [requires2fa, setRequires2fa] = useState(false);
  const [showAdminPass, setShowAdminPass] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [isLoadingAdmin, setIsLoadingAdmin] = useState(false);

  // Google SSO / Access Request state
  const [googleEmail, setGoogleEmail] = useState('');
  const [googleName, setGoogleName] = useState('');
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [isLoadingGoogle, setIsLoadingGoogle] = useState(false);

  const googleBtnContainerRef = useRef<HTMLDivElement>(null);
  const totpInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (requires2fa) {
      setTimeout(() => totpInputRef.current?.focus(), 60);
    }
  }, [requires2fa]);

  // Load Google Identity Services (GSI) script when on Google tab
  useEffect(() => {
    if (tab !== 'google' || !hasRealGoogleClientId) return;
    const scriptId = 'google-gsi-client';
    if (!document.getElementById(scriptId)) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => initGoogleButton();
      document.body.appendChild(script);
    } else {
      initGoogleButton();
    }
  }, [tab, hasRealGoogleClientId]);

  const initGoogleButton = () => {
    const google = (window as any).google;
    if (google && googleBtnContainerRef.current) {
      try {
        google.accounts.id.initialize({
          client_id: (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID,
          callback: async (response: any) => {
            if (response.credential) {
              setIsLoadingGoogle(true);
              setGoogleError(null);
              const res = await loginGoogle({ credential: response.credential });
              setIsLoadingGoogle(false);
              if (res.success && res.user) {
                if (res.status === 'APPROVED') {
                  onLoginSuccess(res.user);
                } else if (res.status === 'PENDING') {
                  onPendingApproval(res.user);
                }
              } else {
                setGoogleError(res.error || res.message || 'Đăng nhập Google thất bại');
              }
            }
          },
        });

        googleBtnContainerRef.current.innerHTML = '';
        google.accounts.id.renderButton(googleBtnContainerRef.current, {
          theme: 'outline',
          size: 'large',
          width: 340,
          text: 'signin_with',
          shape: 'rectangular',
          logo_alignment: 'left',
        });
      } catch (err) {
        console.warn('Google GSI button render exception:', err);
      }
    }
  };

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminUser.trim() || !adminPass.trim()) {
      setAdminError('Vui lòng nhập đầy đủ tài khoản và mật khẩu');
      return;
    }
    if (requires2fa && totpCode.trim().length !== 6) {
      setAdminError('Vui lòng nhập đủ 6 chữ số từ ứng dụng Authenticator');
      return;
    }
    setIsLoadingAdmin(true);
    setAdminError(null);

    const res = await loginAdmin(adminUser.trim(), adminPass.trim(), requires2fa ? totpCode.trim() : undefined);
    setIsLoadingAdmin(false);

    if (res.requires2fa) {
      setRequires2fa(true);
      if (res.error) setAdminError(res.error);
      return;
    }

    if (res.success && res.user) {
      onLoginSuccess(res.user);
    } else {
      setAdminError(res.error || 'Tài khoản hoặc mật khẩu không chính xác');
    }
  };

  const handleQuickGoogleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!googleEmail.trim()) {
      setGoogleError('Vui lòng nhập địa chỉ email Google');
      return;
    }
    setIsLoadingGoogle(true);
    setGoogleError(null);

    const res = await loginGoogle({
      email: googleEmail.trim().toLowerCase(),
      name: googleName.trim() || googleEmail.split('@')[0],
    });
    setIsLoadingGoogle(false);

    if (res.success && res.user) {
      if (res.status === 'APPROVED') {
        onLoginSuccess(res.user);
      } else {
        onPendingApproval(res.user);
      }
    } else {
      setGoogleError(res.error || res.message || 'Không thể gửi yêu cầu truy cập');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-[#04090d] overflow-y-auto">
      {/* Subtle Ambient Emerald Lighting */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top_left,_rgba(16,185,129,0.22),_transparent_50%),radial-gradient(ellipse_at_bottom_right,_rgba(6,182,212,0.14),_transparent_50%)]"
      />

      <div className="relative w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 rounded-3xl overflow-hidden shadow-[0_32px_80px_-20px_rgba(0,0,0,0.8)] border border-emerald-500/20 bg-white dark:bg-[#0b121c] animate-fadeIn">
        {/* LEFT COLUMN: LUXURY BRAND & SECURITY SHOWCASE */}
        <div className="lg:col-span-6 relative p-7 sm:p-9 text-white flex flex-col justify-between bg-gradient-to-br from-[#062d26] via-[#073b32] to-[#0a1622] overflow-hidden">
          {/* Subtle decorative grid */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-[0.07]"
            style={{
              backgroundImage:
                'linear-gradient(to right, #34d399 1px, transparent 1px), linear-gradient(to bottom, #34d399 1px, transparent 1px)',
              backgroundSize: '28px 28px',
            }}
          />

          <div className="relative space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-300/30 flex items-center justify-center shadow-lg">
                <Stethoscope className="w-6.5 h-6.5 text-emerald-300" />
              </div>
              <div>
                <div className="text-[10px] font-mono font-bold tracking-[0.2em] uppercase text-emerald-300">
                  Clinical Suite • Local-First
                </div>
                <h1 className="text-lg sm:text-xl font-black tracking-tight uppercase leading-tight">
                  Phòng Khám BS. Trần Văn Diệu
                </h1>
              </div>
            </div>

            <p className="text-xs sm:text-sm text-emerald-50/85 leading-relaxed">
              Hệ thống quản lý phòng khám, kê toa điện tử, <strong>Camera an ninh NVR đa chuẩn</strong> và điều khiển thiết bị thông minh <strong>IoT Tuya / Home Assistant</strong> — vận hành khép kín 100% trên máy chủ riêng.
            </p>

            {/* 4 Enterprise Security Cards */}
            <div className="grid grid-cols-2 gap-2.5 pt-2">
              {[
                { icon: Lock, title: 'AES-256-GCM Vault', desc: 'Mã hóa khóa IoT & Camera' },
                { icon: Smartphone, title: '2FA TOTP (RFC 6238)', desc: 'Xác thực 2 lớp 6 số' },
                { icon: Database, title: 'SQLite WAL 0.1ms', desc: 'Auto Hot Backup mỗi ngày' },
                { icon: Camera, title: 'NVR & IoT Tuya', desc: 'RTSP/HLS & công tắc thông minh' },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="p-3 rounded-xl bg-white/[0.06] border border-white/10 backdrop-blur-xs"
                  >
                    <Icon className="w-4 h-4 text-emerald-300 mb-1.5" />
                    <div className="text-[11px] font-extrabold text-white">{item.title}</div>
                    <div className="text-[10px] text-emerald-100/70 leading-snug mt-0.5">{item.desc}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Legal Compliance Strip */}
          <div className="relative mt-7 pt-5 border-t border-white/10 space-y-2">
            <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-300">
              <Scale className="w-3.5 h-3.5" />
              <span>Tuân Thủ Pháp Luật Việt Nam (2025–2026)</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                'Luật KCB 15/2023/QH15',
                'Thông tư 26/2025/TT-BYT',
                'Luật BVDLCN 91/2025/QH15',
                'Nghị định 96/2023/NĐ-CP',
              ].map((law) => (
                <span
                  key={law}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-400/10 border border-emerald-300/25 text-[10px] font-semibold text-emerald-100"
                >
                  <CheckCircle2 className="w-2.5 h-2.5 text-emerald-300" />
                  {law}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: FULL AUTHENTICATION PANEL */}
        <div className="lg:col-span-6 p-7 sm:p-9 flex flex-col justify-center bg-white dark:bg-[#0b121c]">
          <div className="mb-5">
            <h2 className="text-xl font-black tracking-tight text-slate-900 dark:text-white">
              Đăng nhập hệ thống
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Mọi phiên truy cập đều được kiểm soát Zero-Trust &amp; ghi nhận nhật ký an ninh (Audit Log).
            </p>
          </div>

          {/* Tabs */}
          <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/70 text-xs font-bold mb-5">
            <button
              type="button"
              onClick={() => {
                setTab('admin');
                setAdminError(null);
              }}
              className={`py-2 rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                tab === 'admin'
                  ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Tài khoản &amp; Mật khẩu</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('google');
                setGoogleError(null);
              }}
              className={`py-2 rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                tab === 'google'
                  ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Google SSO / Xin quyền</span>
            </button>
          </div>

          {tab === 'admin' ? (
            <form onSubmit={handleAdminSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Email hoặc Tên đăng nhập
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={adminUser}
                    onChange={(e) => setAdminUser(e.target.value)}
                    placeholder="admin hoặc email thành viên..."
                    className="w-full pl-9 pr-3 py-2.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    required
                    autoComplete="username"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Mật khẩu
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showAdminPass ? 'text' : 'password'}
                    value={adminPass}
                    onChange={(e) => setAdminPass(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full pl-9 pr-10 py-2.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    required
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminPass(!showAdminPass)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-1"
                    aria-label={showAdminPass ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showAdminPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {requires2fa && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 space-y-2">
                  <label className="block text-xs font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-emerald-600" />
                    <span>Mã xác thực 2 lớp (Google Authenticator / Authy)</span>
                  </label>
                  <input
                    ref={totpInputRef}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full px-3 py-2 text-center tracking-[0.5em] text-base font-mono font-black rounded-lg border border-emerald-400 dark:border-emerald-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    autoComplete="one-time-code"
                  />
                </div>
              )}

              {adminError && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{adminError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isLoadingAdmin}
                className="w-full py-2.5 bg-gradient-to-r from-emerald-700 to-teal-700 hover:from-emerald-600 hover:to-teal-600 text-white rounded-xl text-xs font-extrabold transition-all shadow-lg shadow-emerald-900/25 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <span>
                  {isLoadingAdmin
                    ? 'Đang xác thực an ninh...'
                    : requires2fa
                    ? 'Xác nhận 2FA & Vào hệ thống'
                    : 'Đăng nhập an toàn'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
                Hỗ trợ cả <strong>Master Admin</strong> và <strong>tài khoản Bác sĩ / Nhân viên</strong> đã được Admin cấp mật khẩu.
              </p>
            </form>
          ) : (
            <div className="space-y-4">
              {hasRealGoogleClientId ? (
                <>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed text-center">
                    Đăng nhập bằng tài khoản Google đã được xác thực ID Token chính thức từ Google.
                  </p>
                  <div className="flex flex-col items-center justify-center min-h-[44px]">
                    <div ref={googleBtnContainerRef} className="w-full flex justify-center"></div>
                  </div>
                  <div className="relative flex py-1 items-center">
                    <div className="flex-grow border-t border-slate-200 dark:border-slate-800"></div>
                    <span className="flex-shrink mx-3 text-[10px] font-bold text-slate-400 uppercase">
                      Hoặc gửi yêu cầu cấp quyền mới
                    </span>
                    <div className="flex-grow border-t border-slate-200 dark:border-slate-800"></div>
                  </div>
                </>
              ) : (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>
                    Chưa cấu hình <code>VITE_GOOGLE_CLIENT_ID</code>. Biểu mẫu bên dưới chỉ dùng để <strong>gửi yêu cầu xin quyền (Phòng chờ)</strong> — không cấp quyền đăng nhập tự động để chống giả mạo.
                  </span>
                </div>
              )}

              <form onSubmit={handleQuickGoogleSubmit} className="space-y-3">
                <input
                  type="email"
                  value={googleEmail}
                  onChange={(e) => setGoogleEmail(e.target.value)}
                  placeholder="Email của bạn (vidu@gmail.com)"
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  required
                />
                <input
                  type="text"
                  value={googleName}
                  onChange={(e) => setGoogleName(e.target.value)}
                  placeholder="Họ và tên (VD: BS. Nguyễn Minh A)"
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />

                {googleError && (
                  <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{googleError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isLoadingGoogle}
                  className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <span>{isLoadingGoogle ? 'Đang gửi yêu cầu...' : 'Gửi yêu cầu xin quyền truy cập'}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          )}

          <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>100% Local-First SQLite WAL • Mã hóa AES-256-GCM • Luật 91/2025/QH15</span>
          </div>
        </div>
      </div>
    </div>
  );
};
