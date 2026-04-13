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
const emailValue = document.getElementById('emailValue');
const passwordValue = document.getElementById('passwordValue');
const primaryAction = document.getElementById('primaryAction');
const helperCopy = document.getElementById('helperCopy');
const googleGhostButton = document.getElementById('googleGhostButton');
const metaLink = document.getElementById('metaLink');
const footLinkCopy = document.getElementById('footLinkCopy');
const footLinkAction = document.getElementById('footLinkAction');
const arrivedFromAuthCallback =
  window.location.hash.includes('access_token=') || window.location.search.includes('code=');

let extensionSyncPromise = null;
let authRedirectHandled = false;

function setFieldValue(element, value, empty = false) {
  if (!element) {
    return;
  }

  element.textContent = value;
  element.dataset.empty = empty ? 'true' : 'false';
}

function renderLoggedOut() {
  statusBadge.textContent = 'Remember for 30 days';
  statusBadge.dataset.status = 'signed-out';
  title.textContent = 'Welcome back!';
  subtitle.textContent =
    'Enter your credentials to access your account.';
  setFieldValue(emailValue, 'Enter your email address', true);
  setFieldValue(passwordValue, 'Enter your password', true);
  helperCopy.textContent =
    'You can keep using normal text pages for free. Google sign-in is for membership and account sync.';

  if (metaLink) {
    metaLink.textContent = 'Google login only';
    metaLink.href = '#';
    metaLink.onclick = (event) => {
      event.preventDefault();
      primaryAction.click();
    };
  }

  if (footLinkCopy) {
    footLinkCopy.textContent = 'Need pricing details?';
  }

  if (footLinkAction) {
    footLinkAction.textContent = 'View plans';
    footLinkAction.href = buildPricingUrl();
    footLinkAction.onclick = null;
  }

  primaryAction.textContent = 'Continue with Google';
  if (googleGhostButton) {
    googleGhostButton.setAttribute('aria-disabled', 'false');
  }
  primaryAction.onclick = async () => {
    primaryAction.disabled = true;
    primaryAction.textContent = 'Redirecting...';
    if (googleGhostButton) {
      googleGhostButton.setAttribute('aria-disabled', 'true');
    }

    try {
      await signInWithGoogle();
    } catch (error) {
      console.error('[PageNav] Google sign-in failed.', error);
      helperCopy.textContent = error.message || 'Google sign-in failed.';
      primaryAction.disabled = false;
      primaryAction.textContent = 'Continue with Google';
      if (googleGhostButton) {
        googleGhostButton.setAttribute('aria-disabled', 'false');
      }
    }
  };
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

  statusBadge.textContent = 'Connected with Google';
  statusBadge.dataset.status = 'connected';
  title.textContent = `Welcome back, ${snapshot.displayName}`;
  subtitle.textContent =
    'Your account is already linked to this browser.';
  setFieldValue(emailValue, snapshot.email || 'Connected', !snapshot.email);
  setFieldValue(passwordValue, '••••••••');
  helperCopy.textContent =
    planLabel === 'Pro'
      ? 'Your account is ready for YouTube access and web syncing.'
      : youtubeEnabled
        ? 'You are signed in and YouTube is enabled on this account.'
        : 'You are signed in. Text pages are available, and YouTube unlocks once Pro is active.';

  if (metaLink) {
    metaLink.textContent = 'Sign out';
    metaLink.href = '#';
    metaLink.onclick = async (event) => {
      event.preventDefault();
      metaLink.textContent = 'Signing out...';

      try {
        await signOutUser();
        clearExtensionAccount();
        extensionSyncPromise = null;
        window.history.replaceState({}, document.title, window.location.pathname);
      } catch (error) {
        console.error('[PageNav] Sign out failed.', error);
        helperCopy.textContent = error.message || 'Sign out failed.';
        metaLink.textContent = 'Sign out';
      }
    };
  }

  if (footLinkCopy) {
    footLinkCopy.textContent = 'Membership status:';
  }

  if (footLinkAction) {
    footLinkAction.textContent = `${planLabel}${youtubeEnabled ? ' • YouTube enabled' : ' • YouTube locked'}`;
    footLinkAction.href = buildPricingUrl();
    footLinkAction.onclick = null;
  }

  void syncExtensionSession(planLabel)
    .catch((error) => {
      console.error('[PageNav] Extension sync failed.', error);
    });

  void maybeRedirectAfterAuth(planLabel);

  primaryAction.textContent = planLabel === 'Pro' ? 'Manage from home' : 'Upgrade to Pro';
  primaryAction.disabled = false;
  if (googleGhostButton) {
    googleGhostButton.setAttribute('aria-disabled', 'true');
  }
  primaryAction.onclick = () => {
    window.location.href = buildPricingUrl();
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
