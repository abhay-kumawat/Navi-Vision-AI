import { useEffect, useState, type FormEvent } from 'react';
import { SignIn, UserButton } from '@clerk/react';
import { supabase } from '../lib/supabase';
import { clerkEnabled, registerLocal, signInLocal, signInWithGoogle, signOut } from '../lib/auth';
import type { AppUser } from '../types';
import { AlertCircle, Eye, Loader2, LogOut, Mail } from 'lucide-react';

export function AuthScreen() {
  if (clerkEnabled) {
    return (
      <div className="min-h-[100dvh] bg-[#101820] text-[#F4F5F6] flex flex-col items-center justify-center px-4 py-8 gap-6">
        <div className="text-center space-y-2 max-w-md">
          <div className="w-12 h-12 mx-auto rounded-xl bg-[#F29A4A] text-[#101820] flex items-center justify-center shadow-lg shadow-[#F29A4A]/20">
            <Eye className="w-6 h-6 stroke-[2.2]" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">
            NaviVision <span className="text-[#F29A4A]">AI</span>
          </h1>
          <p className="text-xs sm:text-sm text-[#AAB6BF]">
            Your World. Understood. Sign in to unlock your visual intelligence companion.
          </p>
        </div>

        <SignIn
          routing="hash"
          appearance={{
            variables: {
              colorPrimary: '#F29A4A',
              colorPrimaryForeground: '#101820',
              colorBackground: '#18232D',
              colorForeground: '#F4F5F6',
              colorMutedForeground: '#AAB6BF',
              colorInput: '#101820',
              colorInputForeground: '#F4F5F6',
              colorNeutral: '#F4F5F6',
            },
          }}
        />
      </div>
    );
  }

  if (supabase) {
    return <SupabaseAuthModal />;
  }

  return <LocalAuthModal />;
}

function LocalAuthModal() {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.trim() || password.length < 6) {
      setErrorMsg('Please enter a valid email and a password of at least 6 characters.');
      return;
    }
    setBusy(true);
    const err =
      mode === 'signin'
        ? await signInLocal(email, password)
        : await registerLocal(name, email, password);
    if (err) setErrorMsg(err);
    setBusy(false);
  };

  return (
    <div className="min-h-[100dvh] bg-[#101820] text-[#F4F5F6] flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#18232D] p-7 sm:p-8 text-center shadow-2xl">
        <div className="w-12 h-12 mx-auto rounded-xl bg-[#F29A4A] text-[#101820] flex items-center justify-center mb-4 shadow-lg shadow-[#F29A4A]/20">
          <Eye className="w-6 h-6 stroke-[2.2]" />
        </div>
        <h1 className="text-2xl font-bold">
          NaviVision <span className="text-[#F29A4A]">AI</span>
        </h1>
        <p className="text-[#AAB6BF] mt-1.5 text-sm leading-relaxed">
          Your World. Understood. {mode === 'signin' ? 'Sign in' : 'Create an account'} to access your visual companion.
        </p>

        {errorMsg && (
          <div
            role="alert"
            className="mt-5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-left text-xs text-rose-200 flex items-start gap-2.5 leading-relaxed"
          >
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-3 text-left">
          {mode === 'signup' && (
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full name"
              autoComplete="name"
              className="w-full px-4 py-3 rounded-xl bg-[#101820] border border-white/10 focus:border-[#F29A4A] outline-none text-sm placeholder:text-slate-500"
            />
          )}
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            autoComplete="email"
            className="w-full px-4 py-3 rounded-xl bg-[#101820] border border-white/10 focus:border-[#F29A4A] outline-none text-sm placeholder:text-slate-500"
          />
          <input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (min. 6 characters)"
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            className="w-full px-4 py-3 rounded-xl bg-[#101820] border border-white/10 focus:border-[#F29A4A] outline-none text-sm placeholder:text-slate-500"
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full py-3 rounded-xl bg-[#F29A4A] hover:bg-[#f5ad69] text-[#101820] font-semibold text-sm disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
            {mode === 'signin' ? 'Sign In' : 'Create Account'}
          </button>
        </form>

        <div className="mt-4 text-center text-xs text-[#AAB6BF]">
          <button
            type="button"
            onClick={() => {
              setMode((m) => (m === 'signin' ? 'signup' : 'signin'));
              setErrorMsg(null);
            }}
            className="hover:text-[#F29A4A] transition-colors"
          >
            {mode === 'signin' ? 'New here? Create an account' : 'Already have an account? Sign in'}
          </button>
        </div>

        <p className="text-[11px] text-slate-400 mt-5 leading-relaxed">
          Your camera feed never leaves this device — sign-in protects access to your assistant workspace.
        </p>
      </div>
    </div>
  );
}

function SupabaseAuthModal() {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const err =
      search.get('error_description') ||
      hash.get('error_description') ||
      search.get('error') ||
      hash.get('error');
    if (err) {
      setErrorMsg(err.replace(/\+/g, ' '));
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  const handleGoogle = async () => {
    setErrorMsg(null);
    setBusy(true);
    const err = await signInWithGoogle();
    if (err) {
      setErrorMsg(err);
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.trim() || password.length < 6) {
      setErrorMsg('Please enter a valid email and a password of at least 6 characters.');
      return;
    }
    if (!supabase) {
      setErrorMsg('Supabase authentication is not configured.');
      return;
    }
    setBusy(true);
    const { error } =
      mode === 'signin'
        ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
        : await supabase.auth.signUp({ email: email.trim(), password });

    if (error) {
      setErrorMsg(error.message);
    }
    setBusy(false);
  };

  return (
    <div className="min-h-[100dvh] bg-[#101820] text-[#F4F5F6] flex items-center justify-center px-4 py-8">
      <div className="relative w-full max-w-md rounded-2xl border border-white/10 bg-[#18232D] p-8 text-center shadow-2xl">
        <div className="w-12 h-12 mx-auto rounded-xl bg-[#F29A4A] text-[#101820] flex items-center justify-center mb-5 shadow-lg shadow-[#F29A4A]/20">
          <Eye className="w-6 h-6 stroke-[2.2]" />
        </div>
        <h1 className="text-2xl font-bold">
          NaviVision <span className="text-[#F29A4A]">AI</span>
        </h1>
        <p className="text-[#AAB6BF] mt-2 text-sm leading-relaxed">
          Your World. Understood. Sign in to access NaviVision AI and keep your history private.
        </p>

        {errorMsg && (
          <div
            role="alert"
            className="mt-5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-left text-xs text-rose-200 flex items-start gap-2.5 leading-relaxed"
          >
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleGoogle}
          disabled={busy}
          className="mt-6 w-full py-3.5 rounded-xl bg-white text-slate-900 font-semibold hover:bg-slate-200 disabled:opacity-50 transition-colors flex items-center justify-center gap-3"
        >
          <GoogleIcon />
          Continue with Google
        </button>

        <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
          <div className="h-px flex-1 bg-white/10" />
          <span>or with email</span>
          <div className="h-px flex-1 bg-white/10" />
        </div>

        <form onSubmit={handleEmailSubmit} className="space-y-3 text-left">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            autoComplete="email"
            className="w-full px-4 py-3 rounded-xl bg-[#101820] border border-white/10 focus:border-[#F29A4A] outline-none text-sm placeholder:text-slate-500"
          />
          <input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (min. 6 characters)"
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            className="w-full px-4 py-3 rounded-xl bg-[#101820] border border-white/10 focus:border-[#F29A4A] outline-none text-sm placeholder:text-slate-500"
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full py-3 rounded-xl bg-[#F29A4A] hover:bg-[#f5ad69] text-[#101820] font-semibold text-sm disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
            {mode === 'signin' ? 'Sign in with Email' : 'Create Account'}
          </button>
        </form>

        <div className="mt-4 text-center text-xs text-[#AAB6BF]">
          <button
            type="button"
            onClick={() => {
              setMode((m) => (m === 'signin' ? 'signup' : 'signin'));
              setErrorMsg(null);
            }}
            className="hover:text-[#F29A4A] transition-colors"
          >
            {mode === 'signin' ? 'Need an account? Sign up' : 'Already have an account? Sign in'}
          </button>
        </div>

        <p className="text-xs text-slate-400 mt-5 leading-relaxed">
          Your camera feed never leaves this device — only response text is saved to your history.
        </p>
      </div>
    </div>
  );
}

export function UserMenu({ user }: { user: AppUser }) {
  if (user.provider === 'clerk') {
    return <UserButton />;
  }

  return <AccountUserMenu user={user} />;
}

function AccountUserMenu({ user }: { user: AppUser }) {
  const [open, setOpen] = useState(false);
  const name = user.name || user.email;
  const avatar = user.avatarUrl;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-full border border-slate-700 pl-1 pr-3 py-1 hover:border-slate-500 transition-colors"
      >
        {avatar ? (
          <img src={avatar} alt="" className="w-7 h-7 rounded-full" referrerPolicy="no-referrer" />
        ) : (
          <span className="w-7 h-7 rounded-full bg-[#F29A4A]/20 flex items-center justify-center text-xs font-bold text-[#F29A4A]">
            {(name ?? '?').charAt(0).toUpperCase()}
          </span>
        )}
        <span className="text-sm max-w-[120px] truncate hidden sm:block">{name}</span>
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-52 rounded-xl border border-slate-800 bg-[#18232D] shadow-xl overflow-hidden z-30">
          <div className="px-4 py-3 border-b border-slate-800">
            <p className="text-sm font-medium truncate">{name}</p>
            <p className="text-xs text-slate-400 truncate">{user.email}</p>
          </div>
          <button
            onClick={signOut}
            className="w-full px-4 py-2.5 text-sm text-left flex items-center gap-2 hover:bg-slate-800 transition-colors text-rose-300"
          >
            <LogOut className="w-4 h-4" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.32A9 9 0 0 0 9 18z" />
      <path fill="#FBBC05" d="M3.97 10.72a5.41 5.41 0 0 1 0-3.44V4.96H.96a9 9 0 0 0 0 8.08l3.01-2.32z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.9 11.42 0 9 0A9 9 0 0 0 .96 4.96l3.01 2.32C4.68 5.16 6.66 3.58 9 3.58z" />
    </svg>
  );
}
