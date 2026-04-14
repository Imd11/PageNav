import {
  formatPlanLabel,
  getSession,
  getUserSnapshot,
  onSessionChanged,
  signOutUser
} from './auth-client.js';
import { clearExtensionAccount, syncExtensionAccount } from './extension-bridge.js';
import { buildAccountUrl, buildLoginUrl } from './supabase-config.js';

const accountShell = document.getElementById('accountShell');
const accountMenu = document.getElementById('accountMenu');
const accountButton = document.getElementById('accountButton');
const accountLabel = document.getElementById('accountLabel');
const accountSubLabel = document.getElementById('accountSubLabel');
const accountAvatar = document.getElementById('accountAvatar');
const accountMenuLink = document.getElementById('accountMenuLink');
const accountSignOutButton = document.getElementById('accountSignOutButton');

let isLoggedIn = false;

function renderAvatarContent({ avatarUrl = '', fallbackText = '' }) {
  if (!accountAvatar) {
    return;
  }

  if (avatarUrl) {
    const image = document.createElement('img');
    image.src = avatarUrl;
    image.alt = 'Account avatar';
    accountAvatar.replaceChildren(image);
    return;
  }

  accountAvatar.replaceChildren();
  accountAvatar.textContent = fallbackText;
}

function setMenuOpen(isOpen) {
  if (!accountShell || !accountButton || !accountMenu) {
    return;
  }

  accountShell.dataset.open = isOpen ? 'true' : 'false';
  accountButton.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  accountMenu.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
}

async function handleSignOut() {
  if (!accountSignOutButton) {
    return;
  }

  accountSignOutButton.disabled = true;
  accountSignOutButton.textContent = 'Signing out...';

  try {
    await signOutUser();
    clearExtensionAccount();
    setMenuOpen(false);
    renderLoggedOut();
  } catch (error) {
    console.error('[PageNav] Header sign out failed.', error);
    accountSignOutButton.textContent = 'Sign out';
    accountSignOutButton.disabled = false;
  }
}

function renderLoggedOut() {
  if (!accountButton || !accountLabel || !accountSubLabel || !accountAvatar) {
    return;
  }

  isLoggedIn = false;
  setMenuOpen(false);
  accountButton.dataset.state = 'logged-out';
  accountButton.title = 'Log in';
  accountLabel.textContent = 'Log in';
  accountSubLabel.textContent = '';
  renderAvatarContent({ fallbackText: '' });
  accountButton.onclick = () => {
    window.location.href = buildLoginUrl();
  };

  if (accountMenuLink) {
    accountMenuLink.href = buildAccountUrl();
  }

  if (accountSignOutButton) {
    accountSignOutButton.textContent = 'Sign out';
    accountSignOutButton.disabled = false;
  }
}

function renderLoggedIn(snapshot) {
  if (!accountButton || !accountLabel || !accountSubLabel || !accountAvatar) {
    return;
  }

  isLoggedIn = true;
  const planLabel = formatPlanLabel(snapshot.entitlements?.plan);
  const avatarUrl =
    snapshot.profile?.avatar_url ||
    snapshot.user?.user_metadata?.avatar_url ||
    snapshot.user?.user_metadata?.picture ||
    '';

  setMenuOpen(false);
  accountButton.dataset.state = 'logged-in';
  accountButton.title = snapshot.displayName;
  accountLabel.textContent = snapshot.displayName;
  accountSubLabel.textContent = `${planLabel} account`;
  renderAvatarContent({ avatarUrl, fallbackText: snapshot.initials });
  accountButton.onclick = (event) => {
    event.preventDefault();
    setMenuOpen(accountShell?.dataset.open !== 'true');
  };

  if (accountMenuLink) {
    accountMenuLink.href = buildAccountUrl();
  }

  if (accountSignOutButton) {
    accountSignOutButton.textContent = 'Sign out';
    accountSignOutButton.disabled = false;
    accountSignOutButton.onclick = handleSignOut;
  }
}

async function syncHeaderAccountState() {
  try {
    const snapshot = await getUserSnapshot();
    if (!snapshot) {
      renderLoggedOut();
      return;
    }

    renderLoggedIn(snapshot);
    const session = await getSession();
    if (session?.access_token) {
      void syncExtensionAccount(session);
    }
  } catch (error) {
    console.error('[PageNav] Failed to load header auth state.', error);
    renderLoggedOut();
  }
}

async function initHeaderAccountState() {
  await syncHeaderAccountState();

  document.addEventListener('click', (event) => {
    if (!accountShell || !isLoggedIn) {
      return;
    }

    if (!accountShell.contains(event.target)) {
      setMenuOpen(false);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      setMenuOpen(false);
    }
  });

  onSessionChanged((snapshot) => {
    if (!snapshot) {
      renderLoggedOut();
      return;
    }

    renderLoggedIn(snapshot);
    void getSession().then((session) => {
      if (session?.access_token) {
        return syncExtensionAccount(session);
      }

      return false;
    });
  });
}

initHeaderAccountState();
