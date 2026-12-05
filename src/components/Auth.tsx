import { useEffect, useState, type FormEvent } from 'react';
import { SignIn, SignInButton, UserButton, useUser } from '@clerk/react';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { AppUser } from '../types';
import { AlertCircle, Eye, Loader2, LogOut, Mail, Sparkles, X } from 'lucide-react';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
export const clerkEnabled = Boolean(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);

function mapSupabaseUser(user: SupabaseUser | null): AppUser | null {
  if (!user) return null;
  return {
    id: user.id,
    name: (user.user_metadata?.full_name as string | undefined) ?? user.email ?? null,
    email: user.email ?? null,
    avatarUrl: (user.user_metadata?.avatar_url as string | undefined) ?? null,
    provider: 'supabase',
  };
}

function useClerkAuth() {
  const { isLoaded, isSignedIn, user } = useUser();
  const mapped: AppUser | null =
    isLoaded && isSignedIn && user
      ? {
          id: user.id,
          name: user.fullName ?? user.primaryEmailAddress?.emailAddress ?? null,
          email: user.primaryEmailAddress?.emailAddress ?? null,
          avatarUrl: user.imageUrl ?? null,
          provider: 'clerk',
        }
      : null;
  return { user: mapped, loading: !isLoaded };
}

function useSupabaseAuth() {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUser(mapSupabaseUser(data.session?.user ?? null));
      setLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(mapSupabaseUser(session?.user ?? null));
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  return { user, loading };
}

export const useAuth = clerkEnabled ? useClerkAuth : useSupabaseAuth;

export async function signInWithGoogle(): Promise<string | null> {
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/settings`, {
      headers: { apikey: supabaseAnonKey },
    });
    if (res.ok) {
      const settings = (await res.json()) as { external?: { google?: boolean } };
      if (settings.external && settings.external.google === false) {
        return 'Add VITE_CLERK_PUBLISHABLE_KEY to .env (from dashboard.clerk.com) to open Clerk Google Sign-In, or enable Google in Supabase Dashboard.';
      }
    }
  } catch {
    // Fall through to standard OAuth call if settings preflight fails
  }

  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin },
  });
  return error ? error.message : null;
}

export async function signOut() {
  await supabase.auth.signOut();
}

export function SignInActionButton({ onFallbackOpen }: { onFallbackOpen: () => void }) {
  if (clerkEnabled) {
    return (
      <SignInButton
        mode="modal"
        appearance={{
          variables: {
            colorPrimary: '#fbbf24',
            colorPrimaryForeground: '#090d16',
            colorBackground: '#101622',
            colorForeground: '#f1f5f9',
            colorMutedForeground: '#94a3b8',
            colorInput: '#090d16',
            colorInputForeground: '#f1f5f9',
            colorNeutral: '#f1f5f9',
          },
        }}
      >
        <button
          type="button"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs sm:text-sm transition-colors shadow-md shadow-amber-400/15"
        >
          <Sparkles className="w-3.5 h-3.5" />
          Sign in
        </button>
      </SignInButton>
    );
  }

  return (
    <button
      type="button"
      onClick={onFallbackOpen}
      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs sm:text-sm transition-colors shadow-md shadow-amber-400/15"
    >
      <Sparkles className="w-3.5 h-3.5" />
      Sign in
    </button>
  );
}

export function AuthScreen({ onGuest, onClose }: { onGuest?: () => void; onClose?: () => void }) {
  if (clerkEnabled) {
    return (
      <div
        className={
          onClose
            ? 'fixed inset-0 z-50 bg-black/75 backdrop-blur-sm text-slate-100 flex items-center justify-center px-4 py-8'
            : 'min-h-screen bg-[#080b12] text-slate-100 flex items-center justify-center px-4 py-8'
        }
      >
        <div className="relative">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close sign in"
              className="absolute -top-3 -right-3 z-10 p-2 rounded-full bg-[#101622] border border-white/15 text-slate-300 hover:text-white shadow-lg transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <SignIn
            routing="hash"
            appearance={{
              variables: {
                colorPrimary: '#fbbf24',
                colorPrimaryForeground: '#090d16',
                colorBackground: '#101622',
                colorForeground: '#f1f5f9',
                colorMutedForeground: '#94a3b8',
                colorInput: '#090d16',
                colorInputForeground: '#f1f5f9',
                colorNeutral: '#f1f5f9',
              },
            }}
          />
        </div>
      </div>
    );
  }

  return <SupabaseAuthModal onGuest={onGuest} onClose={onClose} />;
}

function SupabaseAuthModal({ onGuest, onClose }: { onGuest?: () => void; onClose?: () => void }) {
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
    <div
      className={
        onClose
          ? 'fixed inset-0 z-50 bg-black/75 backdrop-blur-sm text-slate-100 flex items-center justify-center px-4 py-8'
          : 'min-h-screen bg-[#080b12] text-slate-100 flex items-center justify-center px-4 py-8'
      }
    >
      <div className="relative w-full max-w-md rounded-2xl border border-white/10 bg-[#101622] p-8 text-center shadow-2xl">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in"
            className="absolute top-4 right-4 p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        )}
        <div className="w-12 h-12 mx-auto rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center mb-5 shadow-lg shadow-amber-400/20">
          <Eye className="w-6 h-6 stroke-[2.2]" />
        </div>
        <h1 className="text-2xl font-bold">
          NaviVision <span className="text-amber-400">AI</span>
        </h1>
        <p className="text-slate-400 mt-2 text-sm leading-relaxed">
          See the World Through AI. Sign in to keep your assistant history private to your account.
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

        <div className="my-5 flex items-center gap-3 text-xs text-slate-500">
          <div className="h-px flex-1 bg-slate-800" />
          <span>or with email</span>
          <div className="h-px flex-1 bg-slate-800" />
        </div>

        <form onSubmit={handleEmailSubmit} className="space-y-3 text-left">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            autoComplete="email"
            className="w-full px-4 py-3 rounded-xl bg-[#090d16] border border-white/10 focus:border-amber-400 outline-none text-sm placeholder:text-slate-500"
          />
          <input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (min. 6 characters)"
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            className="w-full px-4 py-3 rounded-xl bg-[#090d16] border border-white/10 focus:border-amber-400 outline-none text-sm placeholder:text-slate-500"
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-sm disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
            {mode === 'signin' ? 'Sign in with Email' : 'Create Account'}
          </button>
        </form>

        <div className="mt-4 flex items-center justify-between text-xs text-slate-400">
          <button
            type="button"
            onClick={() => {
              setMode((m) => (m === 'signin' ? 'signup' : 'signin'));
              setErrorMsg(null);
            }}
            className="hover:text-amber-300 transition-colors"
          >
            {mode === 'signin' ? 'Need an account? Sign up' : 'Already have an account? Sign in'}
          </button>
          {onGuest && (
            <button
              type="button"
              onClick={onGuest}
              className="hover:text-slate-200 underline underline-offset-4 transition-colors"
            >
              Continue as guest
            </button>
          )}
        </div>

        <p className="text-xs text-slate-500 mt-5 leading-relaxed">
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

  return <SupabaseUserMenu user={user} />;
}

function SupabaseUserMenu({ user }: { user: AppUser }) {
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
          <span className="w-7 h-7 rounded-full bg-amber-400/20 flex items-center justify-center text-xs font-bold text-amber-300">
            {(name ?? '?').charAt(0).toUpperCase()}
          </span>
        )}
        <span className="text-sm max-w-[120px] truncate hidden sm:block">{name}</span>
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-52 rounded-xl border border-slate-800 bg-[#101622] shadow-xl overflow-hidden z-30">
          <div className="px-4 py-3 border-b border-slate-800">
            <p className="text-sm font-medium truncate">{name}</p>
            <p className="text-xs text-slate-500 truncate">{user.email}</p>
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
