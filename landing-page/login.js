import {
  buildAccountUrl,
  buildHomeUrl,
  buildLoginUrl,
  buildPricingUrl,
  buildSignupUrl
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

const mode = document.body.dataset.mode === 'signup' ? 'signup' : 'login';
const isSignup = mode === 'signup';

const title = document.getElementById('authTitle');
const subtitle = document.getElementById('authSubtitle');
const topSwitchLink = document.getElementById('topSwitchLink');
const nameFieldRow = document.getElementById('nameFieldRow');
const nameValue = document.getElementById('nameValue');
const emailValue = document.getElementById('emailValue');
const passwordValue = document.getElementById('passwordValue');
const statusBadge = document.getElementById('statusBadge');
const metaLink = document.getElementById('metaLink');
const primaryAction = document.getElementById('primaryAction');
const secondaryAuth = document.getElementById('secondaryAuth');
const googleGhostButton = document.getElementById('googleGhostButton');
const googleGhostLabel = document.getElementById('googleGhostLabel');
const helperCopy = document.getElementById('helperCopy');
const footLinkCopy = document.getElementById('footLinkCopy');
const footLinkAction = document.getElementById('footLinkAction');
const arrivedFromAuthCallback =
  window.location.hash.includes('access_token=') || window.location.search.includes('code=');

let extensionSyncPromise = null;
let authRedirectHandled = false;

function setInputValue(element, value = '', placeholder = '', readOnly = false) {
  if (!element) {
    return;
  }

  element.value = value;
  element.placeholder = placeholder;
  element.readOnly = readOnly;
}

function showHelper(message = '') {
  if (!helperCopy) {
    return;
  }

  helperCopy.hidden = !message;
  helperCopy.textContent = message;
}

function applyLoggedOutCopy() {
  if (topSwitchLink) {
    topSwitchLink.textContent = isSignup ? 'Log in' : 'Sign up';
    topSwitchLink.href = isSignup ? buildLoginUrl() : buildSignupUrl();
  }

  if (title) {
    title.textContent = isSignup ? 'Get Started Now' : 'Welcome back!';
  }

  if (subtitle) {
    subtitle.textContent = isSignup ? '' : 'Enter your Credentials to access your account';
    subtitle.style.display = isSignup ? 'none' : '';
  }

  if (nameFieldRow) {
    nameFieldRow.hidden = !isSignup;
  }

  setInputValue(nameValue, '', 'Enter your name', false);
  setInputValue(emailValue, '', 'Enter your email address', false);
  setInputValue(passwordValue, '', 'Enter your password', false);

  if (statusBadge) {
    statusBadge.dataset.status = 'signed-out';
    statusBadge.textContent = isSignup
      ? 'I agree to the terms & policy'
      : 'Remember for 30 days';
  }

  if (metaLink) {
    if (isSignup) {
      metaLink.hidden = true;
      metaLink.onclick = null;
      metaLink.removeAttribute('href');
    } else {
      metaLink.hidden = false;
      metaLink.textContent = 'forgot password';
      metaLink.href = '#';
      metaLink.onclick = (event) => {
        event.preventDefault();
      };
    }
  }

  if (primaryAction) {
    primaryAction.disabled = false;
    primaryAction.textContent = isSignup ? 'Signup' : 'Login';
    primaryAction.onclick = async () => {
      primaryAction.disabled = true;
      primaryAction.textContent = 'Redirecting...';

      try {
        await signInWithGoogle();
      } catch (error) {
        console.error('[PageNav] Google sign-in failed.', error);
        primaryAction.disabled = false;
        primaryAction.textContent = isSignup ? 'Signup' : 'Login';
        showHelper(error.message || 'Google sign-in failed.');
      }
    };
  }

  if (secondaryAuth) {
    secondaryAuth.hidden = false;
  }

  if (googleGhostLabel) {
    googleGhostLabel.textContent = isSignup ? 'Sign up with Google' : 'Sign in with Google';
  }

  if (googleGhostButton) {
    googleGhostButton.disabled = false;
    googleGhostButton.onclick = () => primaryAction?.click();
  }

  if (footLinkCopy) {
    footLinkCopy.textContent = isSignup ? 'Have an account?' : 'Don’t have an account?';
  }

  if (footLinkAction) {
    footLinkAction.textContent = isSignup ? 'Sign In' : 'Sign Up';
    footLinkAction.href = isSignup ? buildLoginUrl() : buildSignupUrl();
    footLinkAction.onclick = null;
  }

  showHelper('');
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
    showHelper(
      planLabel === 'Pro'
        ? 'Your account is ready and synced to this browser.'
        : 'Your account is linked. YouTube unlocks once Pro is active.'
    );
  }

  return didSync;
}

async function maybeRedirectAfterAuth(planLabel) {
  if (!arrivedFromAuthCallback || authRedirectHandled) {
    return;
  }

  authRedirectHandled = true;
  showHelper('Account connected. Redirecting...');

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

  if (topSwitchLink) {
    topSwitchLink.textContent = 'Home';
    topSwitchLink.href = buildHomeUrl();
  }

  if (title) {
    title.textContent = `Welcome back!`;
  }

  if (subtitle) {
    subtitle.textContent = 'Your account is already connected.';
    subtitle.style.display = '';
  }

  if (nameFieldRow) {
    nameFieldRow.hidden = !isSignup;
  }

  setInputValue(nameValue, snapshot.displayName || '', 'Enter your name', true);
  setInputValue(emailValue, snapshot.email || '', 'Enter your email address', true);
  setInputValue(passwordValue, '••••••••', 'Enter your password', true);

  if (statusBadge) {
    statusBadge.dataset.status = 'connected';
    statusBadge.textContent = 'Connected with Google';
  }

  if (metaLink) {
    metaLink.hidden = false;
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
        metaLink.textContent = 'Sign out';
        showHelper(error.message || 'Sign out failed.');
      }
    };
  }

  if (primaryAction) {
    primaryAction.disabled = false;
    primaryAction.textContent = 'Account';
    primaryAction.onclick = () => {
      window.location.href = buildAccountUrl();
    };
  }

  if (secondaryAuth) {
    secondaryAuth.hidden = true;
  }

  if (footLinkCopy) {
    footLinkCopy.textContent = 'Membership status:';
  }

  if (footLinkAction) {
    footLinkAction.textContent = `${planLabel}${youtubeEnabled ? ' • YouTube enabled' : ' • YouTube locked'}`;
    footLinkAction.href = buildPricingUrl();
    footLinkAction.onclick = null;
  }

  void syncExtensionSession(planLabel).catch((error) => {
    console.error('[PageNav] Extension sync failed.', error);
  });

  void maybeRedirectAfterAuth(planLabel);
}

async function syncPageState() {
  try {
    const snapshot = await getUserSnapshot();
    if (!snapshot) {
      applyLoggedOutCopy();
      return;
    }

    renderLoggedIn(snapshot);
  } catch (error) {
    console.error('[PageNav] Failed to load auth page state.', error);
    showHelper(error.message || 'Failed to load account state.');
    applyLoggedOutCopy();
  }
}

async function initAuthPage() {
  applyLoggedOutCopy();
  await syncPageState();

  if (!arrivedFromAuthCallback && (window.location.hash.includes('access_token') || window.location.search.includes('code='))) {
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  onSessionChanged((snapshot) => {
    if (!snapshot) {
      applyLoggedOutCopy();
      return;
    }

    renderLoggedIn(snapshot);
  });
}

initAuthPage();
