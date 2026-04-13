import type { MembershipSnapshot, PageNavTheme } from '../shared/types';
import { DEFAULT_SETTINGS, PAGE_URLS, THEME_OPTIONS } from '../shared/constants';
import { getMessage, localizeDocument } from '../shared/i18n';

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
  name: 'Free',
  meta: '',
  actionLabel: 'Upgrade to Pro',
  actionUrl: `${PAGE_URLS.HOME}#price`,
};

const toggleEl = document.getElementById('toggle') as HTMLDivElement;
const domainEl = document.getElementById('domain') as HTMLSpanElement;
const settingsLink = document.getElementById('settingsLink') as HTMLAnchorElement;
const themeGrid = document.getElementById('themeGrid') as HTMLDivElement;
const planNameEl = document.getElementById('planName') as HTMLDivElement;
const planMetaEl = document.getElementById('planMeta') as HTMLDivElement;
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

  await loadSettings();
  await loadSiteSettings();
  await loadMembershipState();
  renderPlanCard();
  renderThemeSelection();
  bindEvents();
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

function renderPlanCard(): void {
  planNameEl.textContent = currentPlanState.name;
  planMetaEl.textContent = currentPlanState.meta;
  planMetaEl.hidden = !currentPlanState.meta;
  planActionButtonEl.textContent = currentPlanState.actionLabel;
}

function resolvePlanState(snapshot: MembershipSnapshot): PopupPlanState {
  if (snapshot.account.plan === 'pro' && snapshot.account.youtubeAccess) {
    return {
      name: 'Pro',
      meta: '',
      actionLabel: 'Manage',
      actionUrl: PAGE_URLS.ACCOUNT,
    };
  }

  if (!snapshot.isTrialActive && !snapshot.account.userId) {
    return {
      name: 'Free',
      meta: '',
      actionLabel: 'Log in',
      actionUrl: PAGE_URLS.LOGIN,
    };
  }

  return {
    name: 'Free',
    meta: '',
    actionLabel: 'Upgrade to Pro',
    actionUrl: snapshot.account.userId ? `${PAGE_URLS.HOME}#price` : PAGE_URLS.LOGIN,
  };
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
    void chrome.tabs.create({ url: currentPlanState.actionUrl });
    window.close();
  });

  heroHomeButtonEl.addEventListener('click', () => {
    void chrome.tabs.create({ url: PAGE_URLS.HOME });
    window.close();
  });
}

void init();
