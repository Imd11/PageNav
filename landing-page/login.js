import {
  buildAccountUrl,
  buildHomeUrl,
  buildLoginUrl,
  buildPricingUrl,
  buildSignupUrl,
} from './supabase-config.js';
import {
  formatPlanLabel,
  getSession,
  getUserSnapshot,
  onSessionChanged,
  sendPasswordResetEmail,
  signInWithGoogle,
  signInWithPassword,
  signOutUser,
  signUpWithPassword,
  updateCurrentPassword,
} from './auth-client.js';
import { maybeStartPendingCheckout } from './billing-client.js';
import { clearExtensionAccount, syncExtensionAccount } from './extension-bridge.js';

const mode = document.body.dataset.mode === 'signup' ? 'signup' : 'login';
const isSignup = mode === 'signup';
const urlSearchParams = new URLSearchParams(window.location.search);
const hasAuthTokens =
  window.location.hash.includes('access_token=') || window.location.search.includes('code=');
const isRecoveryMode =
  window.location.hash.includes('type=recovery') || urlSearchParams.get('type') === 'recovery';
const arrivedFromAuthCallback = hasAuthTokens && !isRecoveryMode;

const authForm = document.getElementById('authForm');
const title = document.getElementById('authTitle');
const subtitle = document.getElementById('authSubtitle');
const topSwitchLink = document.getElementById('topSwitchLink');
const nameFieldRow = document.getElementById('nameFieldRow');
const emailFieldRow = document.getElementById('emailFieldRow');
const passwordFieldRow = document.getElementById('passwordFieldRow');
const nameValue = document.getElementById('nameValue');
const emailValue = document.getElementById('emailValue');
const passwordValue = document.getElementById('passwordValue');
const statusBadge = document.getElementById('statusBadge');
const statusCheck = document.getElementById('statusCheck');
const statusText = document.getElementById('statusText');
const metaLink = document.getElementById('metaLink');
const primaryAction = document.getElementById('primaryAction');
const secondaryAuth = document.getElementById('secondaryAuth');
const googleGhostButton = document.getElementById('googleGhostButton');
const googleGhostLabel = document.getElementById('googleGhostLabel');
const helperCopy = document.getElementById('helperCopy');
const footLinkCopy = document.getElementById('footLinkCopy');
const footLinkAction = document.getElementById('footLinkAction');

let currentState = isRecoveryMode ? 'recovery' : mode;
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

function showField(element, visible) {
  if (!element) {
    return;
  }

  element.hidden = !visible;
}

function showHelper(message = '') {
  if (!helperCopy) {
    return;
  }

  helperCopy.hidden = !message;
  helperCopy.textContent = message;
}

function setCheckbox(label, checked = false, disabled = false) {
  if (statusText) {
    statusText.textContent = label;
  }

  if (statusCheck) {
    statusCheck.checked = checked;
    statusCheck.disabled = disabled;
  }

  if (statusBadge) {
    statusBadge.style.cursor = disabled ? 'default' : 'pointer';
  }
}

function setPrimaryButton(label, disabled = false) {
  if (!primaryAction) {
    return;
  }

  primaryAction.textContent = label;
  primaryAction.disabled = disabled;
}

function getCurrentPageUrl() {
  return window.location.href.split('#')[0];
}

function normalizeEmail(value) {
  return value.trim().toLowerCase();
}

function isValidEmail(value) {
  return /\S+@\S+\.\S+/.test(value);
}

function resetAuthUrl() {
  window.history.replaceState({}, document.title, window.location.pathname);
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

async function finishSignedInFlow() {
  const snapshot = await getUserSnapshot();
  const planLabel = formatPlanLabel(snapshot?.entitlements?.plan);

  try {
    await syncExtensionSession(planLabel);
  } catch (error) {
    console.error('[PageNav] Failed to sync extension session.', error);
  }

  try {
    const startedCheckout = await maybeStartPendingCheckout();
    if (startedCheckout) {
      return;
    }
  } catch (error) {
    console.error('[PageNav] Failed to start pending checkout.', error);
  }

  resetAuthUrl();
  window.location.replace(buildHomeUrl());
}

async function maybeRedirectAfterAuth(planLabel) {
  if (!arrivedFromAuthCallback || authRedirectHandled || isRecoveryMode) {
    return;
  }

  authRedirectHandled = true;
  showHelper('Account connected. Redirecting...');

  try {
    await syncExtensionSession(planLabel);
  } catch (error) {
    console.error('[PageNav] Extension sync failed during auth redirect.', error);
  }

  resetAuthUrl();
  window.location.replace(buildHomeUrl());
}

function applyRecoveryCopy() {
  currentState = 'recovery';

  if (topSwitchLink) {
    topSwitchLink.textContent = 'Back to home';
    topSwitchLink.href = buildHomeUrl();
  }

  if (title) {
    title.textContent = 'Set new password';
  }

  if (subtitle) {
    subtitle.textContent = 'Choose a new password to finish recovering your account';
    subtitle.style.display = '';
  }

  showField(nameFieldRow, false);
  showField(emailFieldRow, false);
  showField(passwordFieldRow, true);

  setInputValue(passwordValue, '', 'Enter your password', false);
  setCheckbox('Recovery link active', true, true);

  if (metaLink) {
    metaLink.hidden = true;
    metaLink.onclick = null;
    metaLink.removeAttribute('href');
  }

  if (secondaryAuth) {
    secondaryAuth.hidden = true;
  }

  if (footLinkCopy) {
    footLinkCopy.textContent = 'Remembered it?';
  }

  if (footLinkAction) {
    footLinkAction.textContent = 'Log In';
    footLinkAction.href = buildLoginUrl();
    footLinkAction.onclick = null;
  }

  setPrimaryButton('Update password', false);
  showHelper('');
}

function applyLoggedOutCopy() {
  if (isRecoveryMode) {
    applyRecoveryCopy();
    return;
  }

  currentState = mode;

  if (topSwitchLink) {
    topSwitchLink.textContent = 'Back home';
    topSwitchLink.href = buildHomeUrl();
  }

  if (title) {
    title.textContent = isSignup ? 'Get Started Now' : 'Welcome back!';
  }

  if (subtitle) {
    subtitle.textContent = isSignup ? '' : 'Enter your Credentials to access your account';
    subtitle.style.display = isSignup ? 'none' : '';
  }

  showField(nameFieldRow, isSignup);
  showField(emailFieldRow, true);
  showField(passwordFieldRow, true);

  setInputValue(nameValue, '', 'Enter your name', false);
  setInputValue(emailValue, '', 'Enter your email address', false);
  setInputValue(passwordValue, '', 'Enter your password', false);

  setCheckbox(isSignup ? 'I agree to the terms & policy' : 'Remember for 30 days', false, false);

  if (metaLink) {
    if (isSignup) {
      metaLink.hidden = true;
      metaLink.onclick = null;
      metaLink.removeAttribute('href');
    } else {
      metaLink.hidden = false;
      metaLink.textContent = 'forgot password';
      metaLink.href = '#';
      metaLink.onclick = async (event) => {
        event.preventDefault();
        await handleForgotPassword();
      };
    }
  }

  if (secondaryAuth) {
    secondaryAuth.hidden = false;
  }

  if (googleGhostLabel) {
    googleGhostLabel.textContent = isSignup ? 'Sign up with Google' : 'Sign in with Google';
  }

  if (googleGhostButton) {
    googleGhostButton.disabled = false;
  }

  if (footLinkCopy) {
    footLinkCopy.textContent = isSignup ? 'Have an account?' : 'Don’t have an account?';
  }

  if (footLinkAction) {
    footLinkAction.textContent = isSignup ? 'Sign In' : 'Sign Up';
    footLinkAction.href = isSignup ? buildLoginUrl() : buildSignupUrl();
    footLinkAction.onclick = null;
  }

  setPrimaryButton(isSignup ? 'Signup' : 'Login', false);
  showHelper('');
}

function renderLoggedIn(snapshot) {
  if (isRecoveryMode) {
    applyRecoveryCopy();
    return;
  }

  currentState = 'connected';

  const planLabel = formatPlanLabel(snapshot.entitlements?.plan);
  const youtubeEnabled = snapshot.entitlements?.youtube_access;

  if (topSwitchLink) {
    topSwitchLink.textContent = 'Home';
    topSwitchLink.href = buildHomeUrl();
  }

  if (title) {
    title.textContent = 'Welcome back!';
  }

  if (subtitle) {
    subtitle.textContent = 'Your account is already connected.';
    subtitle.style.display = '';
  }

  showField(nameFieldRow, isSignup);
  showField(emailFieldRow, true);
  showField(passwordFieldRow, true);

  setInputValue(nameValue, snapshot.displayName || '', 'Enter your name', true);
  setInputValue(emailValue, snapshot.email || '', 'Enter your email address', true);
  setInputValue(passwordValue, '••••••••', 'Enter your password', true);

  setCheckbox('Connected', true, true);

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
        window.location.replace(isSignup ? buildSignupUrl() : buildLoginUrl());
      } catch (error) {
        console.error('[PageNav] Sign out failed.', error);
        metaLink.textContent = 'Sign out';
        showHelper(error.message || 'Sign out failed.');
      }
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

  setPrimaryButton('Account', false);

  void syncExtensionSession(planLabel).catch((error) => {
    console.error('[PageNav] Extension sync failed.', error);
  });

  void maybeRedirectAfterAuth(planLabel);
}

async function handleGoogleAuth() {
  setPrimaryButton('Redirecting...', true);
  showHelper('');

  try {
    await signInWithGoogle(getCurrentPageUrl());
  } catch (error) {
    console.error('[PageNav] Google sign-in failed.', error);
    setPrimaryButton(currentState === 'signup' ? 'Signup' : 'Login', false);
    showHelper(error.message || 'Google sign-in failed.');
  }
}

async function handleForgotPassword() {
  const email = normalizeEmail(emailValue?.value || '');
  if (!email) {
    showHelper('Enter your email address first.');
    emailValue?.focus();
    return;
  }

  if (!isValidEmail(email)) {
    showHelper('Enter a valid email address.');
    emailValue?.focus();
    return;
  }

  if (metaLink) {
    metaLink.textContent = 'Sending...';
  }

  try {
    await sendPasswordResetEmail(email);
    showHelper('Password reset email sent. Check your inbox.');
  } catch (error) {
    console.error('[PageNav] Failed to send password reset email.', error);
    showHelper(error.message || 'Failed to send password reset email.');
  } finally {
    if (metaLink) {
      metaLink.textContent = 'forgot password';
    }
  }
}

async function handleEmailLogin() {
  const email = normalizeEmail(emailValue?.value || '');
  const password = passwordValue?.value || '';

  if (!email || !password) {
    showHelper('Enter your email and password.');
    return;
  }

  if (!isValidEmail(email)) {
    showHelper('Enter a valid email address.');
    emailValue?.focus();
    return;
  }

  setPrimaryButton('Signing in...', true);

  try {
    await signInWithPassword(email, password);
    extensionSyncPromise = null;
    showHelper('Signed in. Redirecting...');
    await finishSignedInFlow();
  } catch (error) {
    console.error('[PageNav] Email sign-in failed.', error);
    setPrimaryButton('Login', false);
    showHelper(error.message || 'Email sign-in failed.');
  }
}

async function handleEmailSignup() {
  const fullName = (nameValue?.value || '').trim();
  const email = normalizeEmail(emailValue?.value || '');
  const password = passwordValue?.value || '';
  const acceptedTerms = Boolean(statusCheck?.checked);

  if (!fullName || !email || !password) {
    showHelper('Complete your name, email, and password.');
    return;
  }

  if (!isValidEmail(email)) {
    showHelper('Enter a valid email address.');
    emailValue?.focus();
    return;
  }

  if (password.length < 6) {
    showHelper('Password must be at least 6 characters.');
    passwordValue?.focus();
    return;
  }

  if (!acceptedTerms) {
    showHelper('Accept the terms and policy to continue.');
    statusCheck?.focus();
    return;
  }

  setPrimaryButton('Creating...', true);

  try {
    const data = await signUpWithPassword({
      email,
      password,
      fullName,
    });

    extensionSyncPromise = null;

    if (data.session) {
      showHelper('Account created. Redirecting...');
      await finishSignedInFlow();
      return;
    }

    setPrimaryButton('Signup', false);
    setInputValue(passwordValue, '', 'Enter your password', false);
    showHelper('Account created. Check your inbox to verify your email.');
  } catch (error) {
    console.error('[PageNav] Email signup failed.', error);
    setPrimaryButton('Signup', false);
    showHelper(error.message || 'Email signup failed.');
  }
}

async function handlePasswordRecovery() {
  const password = passwordValue?.value || '';

  if (password.length < 6) {
    showHelper('Password must be at least 6 characters.');
    passwordValue?.focus();
    return;
  }

  setPrimaryButton('Updating...', true);

  try {
    await updateCurrentPassword(password);
    extensionSyncPromise = null;
    showHelper('Password updated. Redirecting...');
    await finishSignedInFlow();
  } catch (error) {
    console.error('[PageNav] Password update failed.', error);
    setPrimaryButton('Update password', false);
    showHelper(error.message || 'Password update failed.');
  }
}

async function handleFormSubmit(event) {
  event.preventDefault();

  if (currentState === 'connected') {
    window.location.href = buildAccountUrl();
    return;
  }

  showHelper('');

  if (currentState === 'recovery') {
    await handlePasswordRecovery();
    return;
  }

  if (currentState === 'signup') {
    await handleEmailSignup();
    return;
  }

  await handleEmailLogin();
}

async function syncPageState() {
  try {
    const snapshot = await getUserSnapshot();
    if (!snapshot) {
      applyLoggedOutCopy();
      return;
    }

    if (isRecoveryMode) {
      applyRecoveryCopy();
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

  if (authForm) {
    authForm.addEventListener('submit', (event) => {
      void handleFormSubmit(event);
    });
  }

  if (googleGhostButton) {
    googleGhostButton.addEventListener('click', () => {
      void handleGoogleAuth();
    });
  }

  await syncPageState();

  onSessionChanged((snapshot) => {
    if (!snapshot) {
      applyLoggedOutCopy();
      return;
    }

    if (isRecoveryMode) {
      applyRecoveryCopy();
      return;
    }

    renderLoggedIn(snapshot);
  });
}

void initAuthPage();
