import {
  buildHomeUrl,
  buildPricingUrl
} from './supabase-config.js';
import {
  formatPlanLabel,
  getSession,
  getUserSnapshot,
  onSessionChanged,
  signInWithGoogle,
  signOutUser
} from './auth-client.js';
import { clearExtensionAccount, syncExtensionAccount } from './extension-bridge.js';

const statusBadge = document.getElementById('statusBadge');
const title = document.getElementById('authTitle');
const subtitle = document.getElementById('authSubtitle');
const planValue = document.getElementById('planValue');
const youtubeValue = document.getElementById('youtubeValue');
const emailValue = document.getElementById('emailValue');
const periodValue = document.getElementById('periodValue');
const primaryAction = document.getElementById('primaryAction');
const secondaryAction = document.getElementById('secondaryAction');
const helperCopy = document.getElementById('helperCopy');
const arrivedFromAuthCallback =
  window.location.hash.includes('access_token=') || window.location.search.includes('code=');

let extensionSyncPromise = null;
let authRedirectHandled = false;

function formatDate(value) {
  if (!value) {
    return 'Not set yet';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'Not set yet';
  }

  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  }).format(date);
}

function renderLoggedOut() {
  statusBadge.textContent = 'Signed out';
  title.textContent = 'Sign in to PageNav';
  subtitle.textContent =
    'Use your Google account to connect PageNav membership and unlock YouTube access once you upgrade.';
  planValue.textContent = 'Free';
  youtubeValue.textContent = 'Locked after trial';
  emailValue.textContent = 'Not connected';
  periodValue.textContent = '3-day local trial';
  helperCopy.textContent =
    'You can keep using normal text pages for free. Google sign-in is for membership and account sync.';

  primaryAction.textContent = 'Continue with Google';
  primaryAction.onclick = async () => {
    primaryAction.disabled = true;
    primaryAction.textContent = 'Redirecting...';

    try {
      await signInWithGoogle();
    } catch (error) {
      console.error('[PageNav] Google sign-in failed.', error);
      helperCopy.textContent = error.message || 'Google sign-in failed.';
      primaryAction.disabled = false;
      primaryAction.textContent = 'Continue with Google';
    }
  };

  secondaryAction.textContent = 'Back to home';
  secondaryAction.href = buildHomeUrl();
  secondaryAction.onclick = null;
}

async function syncExtensionSession(planLabel) {
  if (!extensionSyncPromise) {
    extensionSyncPromise = getSession()
      .then((session) => {
        if (!session?.access_token) {
          return false;
        }

        return syncExtensionAccount(session.access_token);
      })
      .catch((error) => {
        extensionSyncPromise = null;
        throw error;
      });
  }

  const didSync = await extensionSyncPromise;
  if (didSync) {
    helperCopy.textContent =
      planLabel === 'Pro'
        ? 'Your account is ready for YouTube access and has been synced to this browser extension.'
        : 'You are signed in. This browser extension has been linked, but YouTube stays locked until a Pro entitlement is issued.';
  }

  return didSync;
}

async function maybeRedirectAfterAuth(planLabel) {
  if (!arrivedFromAuthCallback || authRedirectHandled) {
    return;
  }

  authRedirectHandled = true;
  helperCopy.textContent = 'Account connected. Redirecting to home...';

  try {
    await syncExtensionSession(planLabel);
  } catch (error) {
    console.error('[PageNav] Extension sync failed during auth redirect.', error);
  }

  window.history.replaceState({}, document.title, window.location.pathname);
  window.location.replace(buildHomeUrl());
}

function renderLoggedIn(snapshot) {
  const planLabel = formatPlanLabel(snapshot.entitlements?.plan);
  const youtubeEnabled = snapshot.entitlements?.youtube_access;
  const expiresAt = snapshot.entitlements?.current_period_end;

  statusBadge.textContent = 'Connected';
  title.textContent = `Welcome back, ${snapshot.displayName}`;
  subtitle.textContent =
    'This page reflects your live account status from Supabase. The extension should read the same membership source of truth.';
  planValue.textContent = planLabel;
  youtubeValue.textContent = youtubeEnabled ? 'Enabled' : 'Not enabled';
  emailValue.textContent = snapshot.email || 'Connected';
  periodValue.textContent = expiresAt ? formatDate(expiresAt) : 'No paid period yet';
  helperCopy.textContent =
    planLabel === 'Pro'
      ? 'Your account is ready for YouTube access.'
      : 'You are signed in, but YouTube remains locked until a Pro entitlement is issued.';

  void syncExtensionSession(planLabel)
    .catch((error) => {
      console.error('[PageNav] Extension sync failed.', error);
    });

  void maybeRedirectAfterAuth(planLabel);

  primaryAction.textContent = planLabel === 'Pro' ? 'Manage from home' : 'Upgrade to Pro';
  primaryAction.disabled = false;
  primaryAction.onclick = () => {
    window.location.href = buildPricingUrl();
  };

  secondaryAction.textContent = 'Sign out';
  secondaryAction.href = '#';
  secondaryAction.onclick = async (event) => {
    event.preventDefault();
    secondaryAction.textContent = 'Signing out...';

    try {
      await signOutUser();
      clearExtensionAccount();
      window.history.replaceState({}, document.title, window.location.pathname);
    } catch (error) {
      console.error('[PageNav] Sign out failed.', error);
      helperCopy.textContent = error.message || 'Sign out failed.';
      secondaryAction.textContent = 'Sign out';
    }
  };
}

async function syncPageState() {
  try {
    const snapshot = await getUserSnapshot();
    if (!snapshot) {
      renderLoggedOut();
      return;
    }

    renderLoggedIn(snapshot);
  } catch (error) {
    console.error('[PageNav] Failed to load login page state.', error);
    helperCopy.textContent = error.message || 'Failed to load account state.';
    renderLoggedOut();
  }
}

async function initLoginPage() {
  await syncPageState();

  if (!arrivedFromAuthCallback && (window.location.hash.includes('access_token') || window.location.search.includes('code='))) {
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  onSessionChanged((snapshot) => {
    if (!snapshot) {
      renderLoggedOut();
      return;
    }

    renderLoggedIn(snapshot);
  });
}

initLoginPage();
