import { formatPlanLabel, getUserSnapshot, onSessionChanged, signOutUser } from './auth-client.js';
import { clearCheckoutStatus, getCheckoutStatus, openBillingPortal } from './billing-client.js';
import { clearExtensionAccount, syncExtensionAccount } from './extension-bridge.js';
import { redeemCode } from './promo-client.js';
import { buildHomeUrl, buildLoginUrl, buildPricingUrl } from './supabase-config.js';

const accountPage = document.getElementById('accountPage');
const avatar = document.getElementById('accountAvatar');
const nameEl = document.getElementById('accountName');
const emailEl = document.getElementById('accountEmail');
const notice = document.getElementById('accountNotice');
const planEl = document.getElementById('accountPlan');
const youtubeEl = document.getElementById('accountYoutube');
const emailDetail = document.getElementById('accountEmailDetail');
const periodEnd = document.getElementById('accountPeriodEnd');
const billingButton = document.getElementById('billingButton');
const signOutButton = document.getElementById('signOutButton');
const redeemForm = document.getElementById('redeemForm');
const redeemInput = document.getElementById('redeemCodeInput');
const redeemButton = document.getElementById('redeemButton');
const redeemHelper = document.getElementById('redeemHelper');
const redeemFeedback = document.getElementById('redeemFeedback');
const redeemCopy = document.getElementById('redeemCopy');

let accountSnapshot = null;

function showNotice(tone, text) {
  if (!notice) {
    return;
  }

  if (!text) {
    notice.hidden = true;
    notice.textContent = '';
    delete notice.dataset.tone;
    return;
  }

  notice.hidden = false;
  notice.dataset.tone = tone;
  notice.textContent = text;
}

function renderCheckoutNotice() {
  const status = getCheckoutStatus();
  if (!status) {
    return;
  }

  showNotice(
    status === 'success' ? 'success' : 'neutral',
    status === 'success'
      ? 'Payment complete. Your Pro access will appear as soon as Stripe finishes syncing.'
      : 'Checkout was canceled. You can come back and upgrade any time.'
  );
  clearCheckoutStatus();
}

function setRedeemFeedback(tone, text) {
  if (!redeemFeedback) {
    return;
  }

  if (!text) {
    redeemFeedback.hidden = true;
    redeemFeedback.textContent = '';
    delete redeemFeedback.dataset.tone;
    return;
  }

  redeemFeedback.hidden = false;
  redeemFeedback.dataset.tone = tone;
  redeemFeedback.textContent = text;
}

function formatDate(value) {
  if (!value) {
    return 'Not set';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'Not set';
  }

  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  }).format(date);
}

function redirectToLogin() {
  window.location.replace(buildLoginUrl());
}

function hasActiveStripeSubscription(snapshot) {
  const source = snapshot?.entitlements?.source;
  const periodEndValue = snapshot?.entitlements?.current_period_end;
  if (source !== 'stripe' || !periodEndValue) {
    return false;
  }

  const periodEndDate = new Date(periodEndValue);
  if (Number.isNaN(periodEndDate.getTime())) {
    return false;
  }

  return periodEndDate.getTime() > Date.now();
}

function renderRedeemAvailability(snapshot) {
  if (!redeemInput || !redeemButton || !redeemHelper || !redeemCopy) {
    return;
  }

  if (hasActiveStripeSubscription(snapshot)) {
    redeemInput.disabled = true;
    redeemButton.disabled = true;
    redeemHelper.textContent = 'Promo codes are available on accounts without an active paid subscription.';
    redeemCopy.textContent = 'Use a valid code to unlock 30 days of Pro access on this account.';
    return;
  }

  redeemInput.disabled = false;
  redeemButton.disabled = false;
  redeemHelper.textContent = 'Codes are redeemed on the current signed-in account.';
  redeemCopy.textContent = 'Use a valid code to unlock 30 days of Pro access on this account.';
}

function renderSnapshot(snapshot) {
  if (!snapshot) {
    redirectToLogin();
    return;
  }

  accountSnapshot = snapshot;

  const planLabel = formatPlanLabel(snapshot.entitlements?.plan);
  const youtubeEnabled = snapshot.entitlements?.youtube_access;
  const avatarUrl =
    snapshot.profile?.avatar_url ||
    snapshot.user?.user_metadata?.avatar_url ||
    snapshot.user?.user_metadata?.picture ||
    '';

  if (avatar) {
    if (avatarUrl) {
      const image = document.createElement('img');
      image.src = avatarUrl;
      image.alt = snapshot.displayName;
      avatar.replaceChildren(image);
    } else {
      avatar.replaceChildren();
      avatar.textContent = snapshot.initials;
    }
  }

  if (nameEl) {
    nameEl.textContent = snapshot.displayName;
  }

  if (emailEl) {
    emailEl.textContent = snapshot.email || 'No email';
  }

  if (planEl) {
    planEl.textContent = planLabel;
  }

  if (youtubeEl) {
    youtubeEl.textContent = youtubeEnabled ? 'Enabled' : 'Locked';
  }

  if (emailDetail) {
    emailDetail.textContent = snapshot.email || 'No email';
  }

  if (periodEnd) {
    periodEnd.textContent = formatDate(snapshot.entitlements?.current_period_end);
  }

  if (billingButton) {
    billingButton.hidden = false;
    if (snapshot.entitlements?.plan === 'pro' && youtubeEnabled) {
      billingButton.textContent = 'Manage billing';
      billingButton.disabled = false;
      billingButton.onclick = async () => {
        billingButton.disabled = true;
        billingButton.textContent = 'Opening...';

        try {
          await openBillingPortal();
        } catch (error) {
          console.error('[PageNav] Failed to open billing portal.', error);
          billingButton.disabled = false;
          billingButton.textContent = 'Manage billing';
        }
      };
    } else {
      billingButton.textContent = 'Upgrade to Pro';
      billingButton.disabled = false;
      billingButton.onclick = () => {
        window.location.assign(buildPricingUrl());
      };
    }
  }

  renderRedeemAvailability(snapshot);

  if (accountPage) {
    accountPage.dataset.state = 'ready';
  }
}

async function syncExtensionSnapshot(snapshot) {
  if (!snapshot?.session?.access_token) {
    return;
  }

  try {
    await syncExtensionAccount(snapshot.session);
  } catch (error) {
    console.error('[PageNav] Failed to sync extension account from account page.', error);
  }
}

async function refreshAccountPage() {
  const snapshot = await getUserSnapshot();
  renderSnapshot(snapshot);
  await syncExtensionSnapshot(snapshot);
  return snapshot;
}

async function loadAccountPage() {
  try {
    await refreshAccountPage();
  } catch (error) {
    console.error('[PageNav] Failed to load account page.', error);
    redirectToLogin();
  }
}

async function handleRedeemSubmit(event) {
  event.preventDefault();

  if (!redeemInput || !redeemButton || redeemInput.disabled || redeemButton.disabled) {
    return;
  }

  const rawCode = redeemInput.value.trim();
  if (!rawCode) {
    setRedeemFeedback('error', 'Enter a code to continue.');
    redeemInput.focus();
    return;
  }

  setRedeemFeedback(null, '');
  redeemButton.disabled = true;
  redeemInput.disabled = true;
  redeemButton.textContent = 'Redeeming...';

  try {
    const result = await redeemCode(rawCode);
    if (!result) {
      return;
    }

    if (!result.success) {
      setRedeemFeedback('error', result.message || 'Unable to redeem this code.');
      return;
    }

    redeemInput.value = '';
    setRedeemFeedback('success', result.message);
    showNotice('success', result.message);
    const snapshot = await refreshAccountPage();
    accountSnapshot = snapshot;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unable to redeem this code right now.';
    setRedeemFeedback('error', message);
  } finally {
    renderRedeemAvailability(accountSnapshot);
    if (redeemButton) {
      redeemButton.disabled = Boolean(redeemInput?.disabled);
      redeemButton.textContent = 'Redeem';
    }
  }
}

async function initAccountPage() {
  renderCheckoutNotice();
  await loadAccountPage();

  onSessionChanged((snapshot) => {
    if (!snapshot) {
      redirectToLogin();
      return;
    }

    renderSnapshot(snapshot);
    void syncExtensionSnapshot(snapshot);
  });
}

if (redeemForm) {
  redeemForm.addEventListener('submit', (event) => {
    void handleRedeemSubmit(event);
  });
}

if (signOutButton) {
  signOutButton.onclick = async () => {
    signOutButton.disabled = true;
    signOutButton.textContent = 'Signing out...';

    try {
      await signOutUser();
      clearExtensionAccount();
      window.location.replace(buildHomeUrl());
    } catch (error) {
      console.error('[PageNav] Account sign out failed.', error);
      signOutButton.disabled = false;
      signOutButton.textContent = 'Sign out';
    }
  };
}

void initAccountPage();
