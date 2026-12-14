import React, { useEffect, useState } from 'react';
import { ArrowLeft, Building2, Mail, Lock, Globe, ChevronLeft, MapPin, Sparkles } from 'lucide-react';
import { apiRequest, setAuthToken } from '../api/client.ts';
import { useI18n } from '../i18n.tsx';
import type { AuthUser } from '../types.ts';
import { SafeImage } from './StatusText.tsx';

interface LoginViewProps {
  initialInvite?: { token: string; email: string } | null;
  initialMode?: 'signin' | 'activate';
  onInviteConsumed?: () => void;
  onAuthenticated: (user: AuthUser) => void;
  onBackToPublic?: () => void;
}

type AuthMode = 'signin' | 'activate' | 'forgot' | 'reset';

function parseInviteInput(raw: string): { token: string; email?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { token: '' };
  const tokenMatch = trimmed.match(/(?:^|[?#&/\s])invite=([A-Za-z0-9_-]+)/);
  if (!tokenMatch || !tokenMatch[1]) {
    return { token: trimmed };
  }
  const emailMatch = trimmed.match(/(?:^|[?#&])email=([^&\s]+)/);
  let extractedEmail: string | undefined;
  if (emailMatch && emailMatch[1]) {
    try {
      extractedEmail = decodeURIComponent(emailMatch[1]).trim().toLowerCase();
    } catch {
      extractedEmail = emailMatch[1].trim().toLowerCase();
    }
  }
  return { token: tokenMatch[1].trim(), email: extractedEmail };
}

export function LoginView({
  initialInvite = null,
  initialMode = 'signin',
  onInviteConsumed,
  onAuthenticated,
  onBackToPublic,
}: LoginViewProps) {
  const { lang, toggleLang, t, trValue } = useI18n();
  const [mode, setMode] = useState<AuthMode>(() =>
    initialInvite || initialMode === 'activate' ? 'activate' : 'signin'
  );
  
  // Form state
  const [email, setEmail] = useState(() => initialInvite?.email || '');
  const [inviteToken, setInviteToken] = useState(() => initialInvite?.token || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  
  // UI state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  useEffect(() => {
    if (initialInvite) {
      setMode('activate');
      if (initialInvite.email) setEmail(initialInvite.email);
      if (initialInvite.token) setInviteToken(initialInvite.token);
      setError(null);
      setInfoMessage(null);
    } else if (initialMode) {
      setMode(initialMode);
      setError(null);
      setInfoMessage(null);
    }
  }, [initialInvite, initialMode]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: any) {
      if (err?.data?.needsActivation) setMode('activate');
      setError(err?.message || 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    const parsedInvite = parseInviteInput(inviteToken);
    if (!parsedInvite.token) {
      setError(lang === 'ar' ? 'رمز الدعوة مطلوب لتفعيل الحساب.' : 'An invitation token is required to activate this account.');
      return;
    }
    const targetEmail = (email.trim() || parsedInvite.email || '').trim().toLowerCase();
    if (!targetEmail) {
      setError(lang === 'ar' ? 'البريد الإلكتروني مطلوب لتفعيل الحساب.' : 'Email is required to activate this account.');
      return;
    }
    if (password.length < 8) {
      setError(lang === 'ar' ? 'يجب أن تكون كلمة المرور 8 أحرف على الأقل.' : 'Choose a password of at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError(lang === 'ar' ? 'كلمتا المرور غير متطابقتين.' : 'Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/auth/activate', {
        method: 'POST',
        body: JSON.stringify({ email: targetEmail, inviteToken: parsedInvite.token, password }),
      });
      setInviteToken('');
      onInviteConsumed?.();
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: any) {
      setError(err?.message || 'Account activation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setInfoMessage(res.message);
    } catch (err: any) {
      setError(err?.message || 'Unable to process request.');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    if (password.length < 8) {
      setError(lang === 'ar' ? 'يجب أن تكون كلمة المرور 8 أحرف على الأقل.' : 'New password must be at least 8 characters.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email, resetToken, newPassword: password }),
      });
      setInfoMessage(res.message);
      setPassword('');
      setResetToken('');
      setMode('signin');
    } catch (err: any) {
      setError(err?.message || 'Reset failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F5F0] flex flex-col lg:flex-row font-sans text-[#0B162C]">
      
      {/* ================= LEFT: IMMERSIVE ARCHITECTURAL PANEL (Desktop Only) ================= */}
      <div className="hidden lg:flex lg:w-[55%] relative flex-col justify-between overflow-hidden bg-[#E8E4D9] p-12">
        
        {/* Large Background Image */}
        <div className="absolute inset-0 z-0">
          <SafeImage
            src="/src/assets/images/prop_harborview_exterior_1795561464800.jpg"
            alt="Architectural Property"
            className="w-full h-full object-cover object-center"
          />
          {/* Soft warm gradient overlay to blend with the cream background */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0B162C]/90 via-[#0B162C]/40 to-transparent" />
          <div className="absolute inset-0 bg-[#F7F5F0]/10 mix-blend-overlay" />
        </div>

        {/* Top Logo (On Image) */}
        <div className="relative z-10 flex items-center gap-3 text-white">
          <div className="w-10 h-10 rounded-xl bg-white/20 backdrop-blur-md flex items-center justify-center border border-white/30">
            <Building2 className="w-5 h-5 text-white" />
          </div>
          <span className="text-xl font-bold tracking-tight">{t('brand')}</span>
        </div>

        {/* Bottom Composition: Text + Floating Card */}
        <div className="relative z-10 flex items-end justify-between gap-8 mt-auto">
          
          {/* Editorial Text */}
          <div className="max-w-md pb-4">
            <h1 className="text-4xl lg:text-5xl font-bold leading-[1.1] tracking-tight text-white mb-6">
              {lang === 'ar' ? (
                <>ارتقِ بتجربة<br/>إدارة عقاراتك.</>
              ) : (
                <>Elevate your<br/>property management.</>
              )}
            </h1>
            <p className="text-base text-slate-200 leading-relaxed max-w-sm">
              {lang === 'ar' 
                ? 'منصة متكاملة تجمع الملاك، المستأجرين، والمدراء في مساحة عمل واحدة أنيقة ومبتكرة.'
                : 'A unified platform bringing owners, tenants, and managers together in one elegant workspace.'}
            </p>
          </div>

          {/* Floating Property Info Card */}
          <div className="bg-white/95 backdrop-blur-xl border border-white/50 p-5 rounded-2xl shadow-2xl w-[260px] shrink-0 transform translate-y-4">
            <div className="flex items-center gap-2 mb-3">
              <Sparkles className="w-4 h-4 text-blue-600" />
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Featured Property</span>
            </div>
            <p className="text-lg font-bold text-[#0B162C] mb-1">Harborview Residences</p>
            <div className="flex items-center gap-1.5 text-sm text-slate-500 mb-4">
              <MapPin className="w-4 h-4" />
              <span>San Francisco, CA</span>
            </div>
            <div className="flex items-center justify-between pt-4 border-t border-slate-100">
              <span className="text-xs font-medium text-slate-500">Available Units</span>
              <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 text-xs font-bold rounded-md">12 Open</span>
            </div>
          </div>
        </div>
      </div>

      {/* ================= RIGHT: AUTHENTICATION FORM ================= */}
      <div className="flex-1 flex flex-col relative">
        
        {/* Top Bar (Mobile Logo & Nav) */}
        <div className="absolute top-0 left-0 right-0 p-6 flex items-center justify-between z-20 lg:justify-end">
          <div className="flex items-center gap-2 lg:hidden text-[#0B162C]">
            <div className="w-8 h-8 rounded-lg bg-[#0B162C] flex items-center justify-center">
              <Building2 className="w-4 h-4 text-white" />
            </div>
            <span className="text-lg font-bold tracking-tight">{t('brand')}</span>
          </div>
          
          <div className="flex items-center gap-4">
            {onBackToPublic && (
              <button
                type="button"
                onClick={onBackToPublic}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-[#0B162C] transition-colors"
              >
                <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
                <span className="hidden sm:inline">{t('backToPublicPortal')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={toggleLang}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-[#0B162C] transition-colors"
            >
              <Globe className="w-4 h-4" />
              <span>{lang === 'en' ? 'العربية' : 'English'}</span>
            </button>
          </div>
        </div>

        {/* Centered Form Container */}
        <div className="flex-1 flex items-center justify-center p-6 sm:p-12 lg:p-16">
          <div className="w-full max-w-[420px]">
            
            {/* Title Area */}
            <div className="mb-8">
              <h2 className="text-3xl font-bold tracking-tight text-[#0B162C] mb-2">
                {mode === 'signin' && (lang === 'ar' ? 'مرحبًا بعودتك' : 'Welcome back')}
                {mode === 'activate' && (lang === 'ar' ? 'تفعيل الحساب' : 'Activate Account')}
                {mode === 'forgot' && (lang === 'ar' ? 'استعادة كلمة المرور' : 'Reset Password')}
                {mode === 'reset' && (lang === 'ar' ? 'تعيين كلمة مرور جديدة' : 'Set New Password')}
              </h2>
              <p className="text-sm text-slate-500">
                {mode === 'signin' && (lang === 'ar' ? 'سجّل الدخول للمتابعة إلى مساحة عملك.' : 'Sign in to continue to your workspace.')}
                {mode === 'activate' && (lang === 'ar' ? 'أدخل رمز الدعوة لتفعيل حسابك.' : 'Enter your invite token to activate.')}
                {mode === 'forgot' && (lang === 'ar' ? 'أدخل بريدك لاستعادة الحساب.' : 'Enter your email to recover.')}
                {mode === 'reset' && (lang === 'ar' ? 'أدخل الرمز وكلمة المرور الجديدة.' : 'Enter reset code and new password.')}
              </p>
            </div>

            {/* Alerts */}
            {error && (
              <div className="mb-6 p-3 rounded-xl bg-red-50 text-xs text-red-600 border border-red-100 font-medium">
                {trValue(error)}
              </div>
            )}
            {infoMessage && (
              <div className="mb-6 p-3 rounded-xl bg-blue-50 text-xs text-blue-700 border border-blue-100 font-medium">
                {trValue(infoMessage)}
              </div>
            )}

            {/* SIGN IN MODE */}
            {mode === 'signin' && (
              <form onSubmit={handleSignIn} className="space-y-5 animate-in fade-in duration-300">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">{t('emailLabel')}</label>
                  <div className="relative group">
                    <Mail className="w-5 h-5 text-slate-400 absolute start-4 top-1/2 -translate-y-1/2 group-focus-within:text-blue-600 transition-colors" />
                    <input
                      type="email"
                      required
                      dir="ltr"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
                      className="w-full ps-11 pe-4 py-3.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all shadow-sm"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="block text-sm font-medium text-slate-700">{t('passwordLabel')}</label>
                    <button
                      type="button"
                      onClick={() => { setMode('forgot'); setError(null); setInfoMessage(null); }}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                    >
                      {t('forgotPassword')}
                    </button>
                  </div>
                  <div className="relative group">
                    <Lock className="w-5 h-5 text-slate-400 absolute start-4 top-1/2 -translate-y-1/2 group-focus-within:text-blue-600 transition-colors" />
                    <input
                      type="password"
                      required
                      dir="ltr"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full ps-11 pe-4 py-3.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all shadow-sm"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3.5 mt-2 bg-[#0B162C] hover:bg-[#1a2b4c] disabled:opacity-60 text-white text-sm font-bold rounded-xl transition-all shadow-lg hover:shadow-xl hover:-translate-y-0.5"
                >
                  {loading ? t('signingIn') : t('signInTab')}
                </button>
              </form>
            )}

            {/* ACTIVATE MODE */}
            {mode === 'activate' && (
              <form onSubmit={handleActivate} className="space-y-4 animate-in fade-in duration-300">
                 <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">{t('emailLabel')}</label>
                  <input
                    type="email"
                    required
                    dir="ltr"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-4 py-3.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all shadow-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">{t('inviteTokenLabel')}</label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={inviteToken}
                    onChange={(e) => {
                      const val = e.target.value;
                      const parsed = parseInviteInput(val);
                      setInviteToken(parsed.token);
                      if (parsed.email && !email.trim()) {
                        setEmail(parsed.email);
                      }
                    }}
                    placeholder={t('inviteTokenPlaceholder')}
                    className="w-full px-4 py-3.5 text-sm font-mono bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all shadow-sm"
                  />
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    {lang === 'ar'
                      ? 'يمكنك لصق رمز الدعوة أو رابط الدعوة كاملاً هنا.'
                      : 'You can paste either the invitation token or the full invitation link.'}
                  </p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">{t('newPasswordLabel')}</label>
                  <input
                    type="password"
                    required
                    dir="ltr"
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-4 py-3.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all shadow-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">{t('confirmPasswordLabel')}</label>
                  <input
                    type="password"
                    required
                    dir="ltr"
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full px-4 py-3.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all shadow-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3.5 mt-2 bg-[#0B162C] hover:bg-[#1a2b4c] disabled:opacity-60 text-white text-sm font-bold rounded-xl transition-all shadow-lg hover:shadow-xl hover:-translate-y-0.5"
                >
                  {loading ? t('activating') : t('activateAndSignIn')}
                </button>
              </form>
            )}

            {/* FORGOT MODE */}
            {mode === 'forgot' && (
              <form onSubmit={handleForgot} className="space-y-5 animate-in fade-in duration-300">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">{t('emailLabel')}</label>
                  <div className="relative group">
                    <Mail className="w-5 h-5 text-slate-400 absolute start-4 top-1/2 -translate-y-1/2 group-focus-within:text-blue-600 transition-colors" />
                    <input
                      type="email"
                      required
                      dir="ltr"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
                      className="w-full ps-11 pe-4 py-3.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all shadow-sm"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3.5 bg-[#0B162C] hover:bg-[#1a2b4c] disabled:opacity-60 text-white text-sm font-bold rounded-xl transition-all shadow-lg hover:shadow-xl hover:-translate-y-0.5"
                >
                  {loading ? t('saving') : t('requestResetBtn')}
                </button>
              </form>
            )}

            {/* RESET MODE */}
            {mode === 'reset' && (
              <form onSubmit={handleReset} className="space-y-4 animate-in fade-in duration-300">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">{t('emailLabel')}</label>
                  <input
                    type="email"
                    required
                    dir="ltr"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-4 py-3.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all shadow-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">{t('resetCodeLabel')}</label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    className="w-full px-4 py-3.5 text-sm font-mono bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all shadow-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">{t('newPasswordLabel')}</label>
                  <input
                    type="password"
                    required
                    dir="ltr"
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-4 py-3.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all shadow-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3.5 mt-2 bg-[#0B162C] hover:bg-[#1a2b4c] disabled:opacity-60 text-white text-sm font-bold rounded-xl transition-all shadow-lg hover:shadow-xl hover:-translate-y-0.5"
                >
                  {loading ? t('saving') : t('updatePasswordBtn')}
                </button>
              </form>
            )}

            {/* Secondary Options (Minimalist Links) */}
            <div className="mt-8 flex flex-col items-center gap-3 border-t border-slate-200/60 pt-6">
              {mode === 'signin' && (
                <>
                  <button
                    type="button"
                    onClick={() => setMode('activate')}
                    className="text-xs font-semibold text-slate-500 hover:text-[#0B162C] transition-colors"
                  >
                    {lang === 'ar' ? 'تفعيل حساب لأول مرة؟' : 'First-time activation?'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('reset')}
                    className="text-xs font-semibold text-slate-500 hover:text-[#0B162C] transition-colors"
                  >
                    {t('useResetCode')}
                  </button>
                </>
              )}

              {mode !== 'signin' && (
                <button
                  type="button"
                  onClick={() => { setMode('signin'); setError(null); setInfoMessage(null); }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-[#0B162C] transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                  {t('backToSignIn')}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}