import { useEffect, useState } from 'react';
import { useUser } from '@clerk/react';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import { supabase } from './supabase';
import type { AppUser } from '../types';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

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

export const useAuth = clerkEnabled ? useClerkAuth : useSupabaseAuth;

export async function signInWithGoogle(): Promise<string | null> {
  if (!supabase) {
    return 'Supabase authentication is not configured in .env. Use Clerk or continue as guest.';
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
  await supabase?.auth.signOut();
}
