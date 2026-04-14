import { formatPlanLabel, getUserSnapshot, onSessionChanged, signOutUser } from './auth-client.js';
import { clearCheckoutStatus, getCheckoutStatus, openBillingPortal } from './billing-client.js';
import { clearExtensionAccount, syncExtensionAccount } from './extension-bridge.js';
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

function renderCheckoutNotice() {
  if (!notice) {
    return;
  }

  const status = getCheckoutStatus();
  if (!status) {
    notice.hidden = true;
    return;
  }

  notice.hidden = false;
  notice.dataset.tone = status === 'success' ? 'success' : 'neutral';
  notice.textContent =
    status === 'success'
      ? 'Payment complete. Your Pro access will appear as soon as Stripe finishes syncing.'
      : 'Checkout was canceled. You can come back and upgrade any time.';
  clearCheckoutStatus();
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

function renderSnapshot(snapshot) {
  if (!snapshot) {
    redirectToLogin();
    return;
  }

  const planLabel = formatPlanLabel(snapshot.entitlements?.plan);
  const youtubeEnabled = snapshot.entitlements?.youtube_access;
  const avatarUrl = snapshot.profile?.avatar_url || snapshot.user?.user_metadata?.avatar_url || snapshot.user?.user_metadata?.picture || '';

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

async function loadAccountPage() {
  try {
    const snapshot = await getUserSnapshot();
    renderSnapshot(snapshot);
    await syncExtensionSnapshot(snapshot);
  } catch (error) {
    console.error('[PageNav] Failed to load account page.', error);
    redirectToLogin();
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
