import type {
  AccountState,
  AccountSessionState,
  MembershipSnapshot,
  PageNavTheme,
} from '../shared/types';
import { ACCOUNT_SYNC_CONFIG, DEFAULT_SETTINGS, PAGE_URLS, THEME_OPTIONS } from '../shared/constants';
import { getMessage, localizeDocument } from '../shared/i18n';
import { storage } from '../shared/storage';

type PopupPlanState = {
  name: string;
  meta: string;
  actionLabel: string;
  actionUrl: string;
};

let isEnabled = true;
let isGloballyEnabled = true;
let currentDomain = '';
let currentTheme: PageNavTheme = DEFAULT_SETTINGS.theme;
let currentPlanState: PopupPlanState = {
  name: getMessage('popupPlanLoading', undefined, 'Checking...'),
  meta: '',
  actionLabel: '',
  actionUrl: '',
};

const toggleEl = document.getElementById('toggle') as HTMLDivElement;
const domainEl = document.getElementById('domain') as HTMLSpanElement;
const settingsLink = document.getElementById('settingsLink') as HTMLAnchorElement;
const themeGrid = document.getElementById('themeGrid') as HTMLDivElement;
const planNameEl = document.getElementById('planName') as HTMLDivElement;
const planMetaEl = document.getElementById('planMeta') as HTMLDivElement;
const planTrialEl = document.getElementById('planTrial') as HTMLDivElement;
const planActionButtonEl = document.getElementById('planActionButton') as HTMLButtonElement;
const heroHomeButtonEl = document.getElementById('heroHomeButton') as HTMLButtonElement;

localizeDocument();

async function init(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url) {
    try {
      const url = new URL(tab.url);
      currentDomain = url.hostname;
      domainEl.textContent = currentDomain;
    } catch {
      const unknownDomain = getMessage('popupUnknownDomain', undefined, 'Unknown');
      domainEl.textContent = unknownDomain;
    }
  }

  await Promise.all([loadSettings(), loadCachedMembershipState()]);
  await loadSiteSettings();
  renderPlanCard();
  renderThemeSelection();
  bindEvents();
  await loadMembershipState();
  renderPlanCard();
}

async function loadSettings(): Promise<void> {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
    if (response.success && response.data) {
      isGloballyEnabled = response.data.enabled;
      currentTheme = response.data.theme ?? DEFAULT_SETTINGS.theme;
      applyPopupTheme(currentTheme);
    }
  } catch (e) {
    console.error('Failed to load settings:', e);
  }
}

async function loadSiteSettings(): Promise<void> {
  if (!currentDomain) {
    isEnabled = isGloballyEnabled;
    updateToggleUI();
    return;
  }

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'GET_SITE_SETTINGS',
      payload: { domain: currentDomain },
    });

    const siteEnabled = response.success && response.data ? response.data.enabled !== false : true;
    isEnabled = isGloballyEnabled && siteEnabled;
    updateToggleUI();
  } catch (e) {
    console.error('Failed to load site settings:', e);
    isEnabled = isGloballyEnabled;
    updateToggleUI();
  }
}

function updateToggleUI(): void {
  toggleEl.classList.toggle('active', isEnabled);
  toggleEl.classList.toggle('disabled', !isGloballyEnabled);
  toggleEl.setAttribute('aria-disabled', String(!isGloballyEnabled));
  toggleEl.title = isGloballyEnabled
    ? ''
    : getMessage(
        'popupDisabledByGlobal',
        undefined,
        'PageNav is disabled globally. Enable it in Settings.'
      );
}

function applyPopupTheme(theme: PageNavTheme): void {
  document.body.dataset.theme = theme;
}

async function loadMembershipState(): Promise<void> {
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'GET_MEMBERSHIP_STATE',
    });

    if (!response.success || !response.data) {
      return;
    }

    const snapshot = response.data as MembershipSnapshot;
    currentPlanState = resolvePlanState(snapshot);
  } catch (e) {
    console.error('Failed to load membership state:', e);
  }
}

async function loadCachedMembershipState(): Promise<void> {
  try {
    const [snapshot, session] = await Promise.all([
      storage.getMembershipSnapshot(),
      storage.getAccountSessionState(),
    ]);

    if (!shouldUseCachedMembershipState(snapshot, session)) {
      return;
    }

    currentPlanState = resolvePlanState(snapshot);
  } catch (e) {
    console.error('Failed to load cached membership state:', e);
  }
}

function renderPlanCard(): void {
  planNameEl.textContent = currentPlanState.name;
  const normalizedPlanName = currentPlanState.name.toLowerCase();
  planNameEl.dataset.plan =
    normalizedPlanName === 'pro' || normalizedPlanName === 'free' ? normalizedPlanName : 'loading';
  planMetaEl.textContent = currentPlanState.meta;
  planMetaEl.hidden = !currentPlanState.meta;
  planTrialEl.hidden = !currentPlanState.meta;
  planActionButtonEl.hidden = !currentPlanState.actionLabel || !currentPlanState.actionUrl;
  if (!planActionButtonEl.hidden) {
    planActionButtonEl.textContent = currentPlanState.actionLabel;
  }
}

function isKnownPeriodEnded(account: AccountState, now = Date.now()): boolean {
  if (account.plan !== 'pro' || !account.currentPeriodEnd) {
    return false;
  }

  const currentPeriodEnd = new Date(account.currentPeriodEnd).getTime();
  if (!Number.isFinite(currentPeriodEnd)) {
    return false;
  }

  return now > currentPeriodEnd + ACCOUNT_SYNC_CONFIG.PERIOD_END_GRACE_MS;
}

function hasTrustedProAccess(account: AccountState, now = Date.now()): boolean {
  return account.plan === 'pro' && !isKnownPeriodEnded(account, now);
}

function shouldUseCachedMembershipState(
  snapshot: MembershipSnapshot,
  session: AccountSessionState,
  now = Date.now()
): boolean {
  const { account } = snapshot;
  if (!account.lastSyncedAt) {
    return false;
  }

  const lastSyncedAt = new Date(account.lastSyncedAt).getTime();
  if (!Number.isFinite(lastSyncedAt)) {
    return false;
  }

  if (now - lastSyncedAt > ACCOUNT_SYNC_CONFIG.MEMBERSHIP_MAX_STALE_MS) {
    return false;
  }

  if ((account.userId ?? null) !== (session.userId ?? null)) {
    return false;
  }

  if (account.plan !== 'pro') {
    return true;
  }

  if (!hasTrustedProAccess(account, now)) {
    return false;
  }

  if (!account.currentPeriodEnd) {
    return true;
  }

  const currentPeriodEnd = new Date(account.currentPeriodEnd).getTime();
  if (!Number.isFinite(currentPeriodEnd)) {
    return true;
  }

  return currentPeriodEnd - now > ACCOUNT_SYNC_CONFIG.PERIOD_END_GRACE_MS;
}

function resolvePlanState(snapshot: MembershipSnapshot): PopupPlanState {
  const trialMeta = getTrialMeta(snapshot);

  if (hasTrustedProAccess(snapshot.account)) {
    return {
      name: getMessage('popupPlanPro', undefined, 'Pro'),
      meta: '',
      actionLabel: getMessage('popupPlanManage', undefined, 'Manage'),
      actionUrl: PAGE_URLS.ACCOUNT,
    };
  }

  if (!snapshot.isTrialActive && !snapshot.account.userId) {
    return {
      name: getMessage('popupPlanFree', undefined, 'Free'),
      meta: trialMeta,
      actionLabel: getMessage('popupPlanUpgrade', undefined, 'Upgrade to Pro'),
      actionUrl: PAGE_URLS.LOGIN,
    };
  }

  return {
    name: getMessage('popupPlanFree', undefined, 'Free'),
    meta: trialMeta,
    actionLabel: getMessage(
      snapshot.account.userId ? 'popupPlanUpgrade' : 'popupPlanLogIn',
      undefined,
      snapshot.account.userId ? 'Upgrade to Pro' : 'Log in'
    ),
    actionUrl: snapshot.account.userId ? `${PAGE_URLS.HOME}#price` : PAGE_URLS.LOGIN,
  };
}

function getTrialMeta(snapshot: MembershipSnapshot): string {
  if (!snapshot.isTrialActive) {
    return getMessage('popupPlanTrialEnded', undefined, 'YouTube trial ended');
  }

  if (snapshot.remainingTrialDays <= 1) {
    return getMessage('popupPlanTrialDayLeft', undefined, 'YouTube trial · 1 day left');
  }

  return getMessage(
    'popupPlanTrialDaysLeft',
    [String(snapshot.remainingTrialDays)],
    `YouTube trial · ${snapshot.remainingTrialDays} days left`
  );
}

function renderThemeSelection(): void {
  const chips = themeGrid.querySelectorAll<HTMLButtonElement>('.theme-chip');
  chips.forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.theme === currentTheme);
  });
}

async function saveTheme(theme: PageNavTheme): Promise<void> {
  currentTheme = theme;
  renderThemeSelection();
  applyPopupTheme(theme);
  await chrome.runtime.sendMessage({
    type: 'SET_SETTINGS',
    payload: { theme },
  });
}

function bindEvents(): void {
  toggleEl.addEventListener('click', async () => {
    if (!isGloballyEnabled) {
      return;
    }

    try {
      toggleEl.classList.add('animate');
      const nextEnabled = !isEnabled;
      isEnabled = nextEnabled;
      updateToggleUI();

      if (!currentDomain) {
        return;
      }

      await chrome.runtime.sendMessage({
        type: 'SET_SITE_SETTINGS',
        payload: { domain: currentDomain, enabled: nextEnabled },
      });
    } catch (e) {
      console.error('Failed to save settings:', e);
      await loadSiteSettings();
    }
  });

  themeGrid.querySelectorAll<HTMLButtonElement>('.theme-chip').forEach((chip) => {
    chip.addEventListener('click', async () => {
      const theme = chip.dataset.theme as PageNavTheme | undefined;
      if (!theme || !THEME_OPTIONS.some((option) => option.value === theme)) {
        return;
      }

      try {
        await saveTheme(theme);
      } catch (e) {
        console.error('Failed to save theme:', e);
      }
    });
  });

  settingsLink.addEventListener('click', (e) => {
    e.preventDefault();
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      window.open(chrome.runtime.getURL('src/options/index.html'));
    }
  });

  planActionButtonEl.addEventListener('click', () => {
    if (!currentPlanState.actionUrl) {
      return;
    }
    void chrome.tabs.create({ url: currentPlanState.actionUrl });
    window.close();
  });

  heroHomeButtonEl.addEventListener('click', () => {
    void chrome.tabs.create({ url: PAGE_URLS.HOME });
    window.close();
  });
}

void init();
