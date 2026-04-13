import {
  formatPlanLabel,
  getUserSnapshot,
  onSessionChanged
} from './auth-client.js';
import { buildLoginUrl } from './supabase-config.js';

const accountButton = document.getElementById('accountButton');
const accountLabel = document.getElementById('accountLabel');
const accountSubLabel = document.getElementById('accountSubLabel');
const accountAvatar = document.getElementById('accountAvatar');

function renderLoggedOut() {
  if (!accountButton || !accountLabel || !accountSubLabel || !accountAvatar) {
    return;
  }

  accountButton.href = buildLoginUrl();
  accountButton.dataset.state = 'logged-out';
  accountLabel.textContent = 'Log in';
  accountSubLabel.textContent = 'Google account';
  accountAvatar.textContent = '→';
}

function renderLoggedIn(snapshot) {
  if (!accountButton || !accountLabel || !accountSubLabel || !accountAvatar) {
    return;
  }

  const planLabel = formatPlanLabel(snapshot.entitlements?.plan);

  accountButton.href = buildLoginUrl();
  accountButton.dataset.state = 'logged-in';
  accountLabel.textContent = snapshot.displayName;
  accountSubLabel.textContent = `${planLabel} account`;
  accountAvatar.textContent = snapshot.initials;
}

async function syncHeaderAccountState() {
  try {
    const snapshot = await getUserSnapshot();
    if (!snapshot) {
      renderLoggedOut();
      return;
    }

    renderLoggedIn(snapshot);
  } catch (error) {
    console.error('[PageNav] Failed to load header auth state.', error);
    renderLoggedOut();
  }
}

async function initHeaderAccountState() {
  await syncHeaderAccountState();

  onSessionChanged((snapshot) => {
    if (!snapshot) {
      renderLoggedOut();
      return;
    }

    renderLoggedIn(snapshot);
  });
}

initHeaderAccountState();
