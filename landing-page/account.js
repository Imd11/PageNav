import { formatPlanLabel, getUserSnapshot, onSessionChanged, signOutUser } from './auth-client.js';
import { clearExtensionAccount } from './extension-bridge.js';
import { buildHomeUrl, buildLoginUrl } from './supabase-config.js';

const accountPage = document.getElementById('accountPage');
const avatar = document.getElementById('accountAvatar');
const name = document.getElementById('accountName');
const email = document.getElementById('accountEmail');
const plan = document.getElementById('accountPlan');
const youtube = document.getElementById('accountYoutube');
const emailDetail = document.getElementById('accountEmailDetail');
const periodEnd = document.getElementById('accountPeriodEnd');
const signOutButton = document.getElementById('signOutButton');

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

  if (name) {
    name.textContent = snapshot.displayName;
  }

  if (email) {
    email.textContent = snapshot.email || 'No email';
  }

  if (plan) {
    plan.textContent = planLabel;
  }

  if (youtube) {
    youtube.textContent = youtubeEnabled ? 'Enabled' : 'Locked';
  }

  if (emailDetail) {
    emailDetail.textContent = snapshot.email || 'No email';
  }

  if (periodEnd) {
    periodEnd.textContent = formatDate(snapshot.entitlements?.current_period_end);
  }

  if (accountPage) {
    accountPage.dataset.state = 'ready';
  }
}

async function loadAccountPage() {
  try {
    renderSnapshot(await getUserSnapshot());
  } catch (error) {
    console.error('[PageNav] Failed to load account page.', error);
    redirectToLogin();
  }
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

loadAccountPage();

onSessionChanged((snapshot) => {
  if (!snapshot) {
    redirectToLogin();
    return;
  }

  renderSnapshot(snapshot);
});
