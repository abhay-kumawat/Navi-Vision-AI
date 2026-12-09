import { useEffect, useState } from 'react';
import { useUser } from '@clerk/react';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import { apiFetch } from './api';
import { supabase } from './supabase';
import type { AppUser } from '../types';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';
const LOCAL_TOKEN_KEY = 'navivision_auth_token';

export const clerkEnabled = Boolean(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);

const localAuthListeners = new Set<(user: AppUser | null) => void>();

function notifyLocalAuth(user: AppUser | null) {
  for (const cb of localAuthListeners) cb(user);
}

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

function mapLocalUser(raw: { id: string; name?: string; email?: string }): AppUser {
  return {
    id: raw.id,
    name: raw.name ?? raw.email ?? null,
    email: raw.email ?? null,
    avatarUrl: null,
    provider: 'local',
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
  const [loading, setLoading] = useState(Boolean(supabase));

  useEffect(() => {
    if (!supabase) return;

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

function useLocalAuth() {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem(LOCAL_TOKEN_KEY)));

  useEffect(() => {
    localAuthListeners.add(setUser);
    const token = localStorage.getItem(LOCAL_TOKEN_KEY);
    if (!token) {
      setLoading(false);
      return () => {
        localAuthListeners.delete(setUser);
      };
    }

    apiFetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } }, 12000)
      .then(async (res) => {
        if (!res.ok) {
          localStorage.removeItem(LOCAL_TOKEN_KEY);
          setUser(null);
          return;
        }
        const data = (await res.json()) as { user: { id: string; name?: string; email?: string } };
        setUser(mapLocalUser(data.user));
      })
      .catch(() => {
        // Keep session unauthenticated if token cannot be verified
        setUser(null);
      })
      .finally(() => setLoading(false));

    return () => {
      localAuthListeners.delete(setUser);
    };
  }, []);

  return { user, loading };
}

export const useAuth = clerkEnabled ? useClerkAuth : supabase ? useSupabaseAuth : useLocalAuth;

export async function signInLocal(email: string, password: string): Promise<string | null> {
  try {
    const res = await apiFetch(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      },
      25000
    );
    const data = (await res.json()) as {
      detail?: string;
      token?: string;
      user?: { id: string; name?: string; email?: string };
    };
    if (!res.ok || !data.token || !data.user) {
      return data.detail || 'Invalid email or password.';
    }
    localStorage.setItem(LOCAL_TOKEN_KEY, data.token);
    notifyLocalAuth(mapLocalUser(data.user));
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : 'Unable to sign in right now.';
  }
}

export async function registerLocal(name: string, email: string, password: string): Promise<string | null> {
  try {
    const res = await apiFetch(
      '/api/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim(), password }),
      },
      25000
    );
    const data = (await res.json()) as {
      detail?: string;
      token?: string;
      user?: { id: string; name?: string; email?: string };
    };
    if (!res.ok || !data.token || !data.user) {
      return data.detail || 'Could not create account.';
    }
    localStorage.setItem(LOCAL_TOKEN_KEY, data.token);
    notifyLocalAuth(mapLocalUser(data.user));
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : 'Unable to register right now.';
  }
}

export async function signInWithGoogle(): Promise<string | null> {
  if (!supabase) {
    return 'Supabase authentication is not configured in environment variables.';
  }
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

export async function signOut(): Promise<void> {
  localStorage.removeItem(LOCAL_TOKEN_KEY);
  notifyLocalAuth(null);
  await supabase?.auth.signOut();
}
