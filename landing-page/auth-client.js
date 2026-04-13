import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import {
  AUTH_STORAGE_KEY,
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_URL,
  buildLoginUrl
} from './supabase-config.js';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: AUTH_STORAGE_KEY
  }
});

function buildDisplayName(user, profile) {
  const explicitName =
    profile?.full_name ||
    user?.user_metadata?.full_name ||
    user?.user_metadata?.name;

  if (explicitName && explicitName.trim()) {
    return explicitName.trim();
  }

  const email = profile?.email || user?.email;
  if (email && email.includes('@')) {
    return email.split('@')[0];
  }

  return 'Account';
}

function buildInitials(label) {
  const normalized = (label || '').trim();
  if (!normalized) {
    return 'PN';
  }

  const parts = normalized.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return normalized.slice(0, 2).toUpperCase();
  }

  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');
}

export function formatPlanLabel(plan) {
  return plan === 'pro' ? 'Pro' : 'Free';
}

export async function getSession() {
  const {
    data: { session },
    error
  } = await supabase.auth.getSession();

  if (error) {
    throw error;
  }

  return session;
}

export async function getUserSnapshot() {
  const session = await getSession();
  if (!session?.user) {
    return null;
  }

  const user = session.user;

  const [profileResult, entitlementResult] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, email, full_name, avatar_url')
      .eq('id', user.id)
      .maybeSingle(),
    supabase
      .from('entitlements')
      .select('user_id, plan, youtube_access, trial_ends_at, current_period_end')
      .eq('user_id', user.id)
      .maybeSingle()
  ]);

  const profile = profileResult.data ?? null;
  const entitlements = entitlementResult.data ?? {
    plan: 'free',
    youtube_access: false,
    trial_ends_at: null,
    current_period_end: null
  };

  const displayName = buildDisplayName(user, profile);

  return {
    session,
    user,
    profile,
    entitlements,
    email: profile?.email || user.email || '',
    displayName,
    initials: buildInitials(displayName)
  };
}

export async function signInWithGoogle(redirectTo = buildLoginUrl()) {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: {
        prompt: 'select_account'
      }
    }
  });

  if (error) {
    throw error;
  }
}

export async function signInWithPassword(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password
  });

  if (error) {
    throw error;
  }

  return data;
}

export async function signUpWithPassword({ email, password, fullName }) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: buildLoginUrl(),
      data: {
        full_name: fullName,
        name: fullName
      }
    }
  });

  if (error) {
    throw error;
  }

  return data;
}

export async function sendPasswordResetEmail(email) {
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: buildLoginUrl()
  });

  if (error) {
    throw error;
  }
}

export async function updateCurrentPassword(password) {
  const { data, error } = await supabase.auth.updateUser({
    password
  });

  if (error) {
    throw error;
  }

  return data;
}

export async function signOutUser() {
  const { error } = await supabase.auth.signOut();
  if (error) {
    throw error;
  }
}

export function onSessionChanged(callback) {
  const {
    data: { subscription }
  } = supabase.auth.onAuthStateChange(async () => {
    try {
      callback(await getUserSnapshot());
    } catch (error) {
      console.error('[PageNav] Failed to refresh auth state.', error);
      callback(null);
    }
  });

  return () => {
    subscription.unsubscribe();
  };
}
