import type { PageNavTheme } from '../shared/types';
import { DEFAULT_SETTINGS, THEME_OPTIONS } from '../shared/constants';

let isEnabled = true;
let isGloballyEnabled = true;
let currentDomain = '';
let currentTheme: PageNavTheme = DEFAULT_SETTINGS.theme;

const toggleEl = document.getElementById('toggle') as HTMLDivElement;
const domainEl = document.getElementById('domain') as HTMLSpanElement;
const headingCountEl = document.getElementById('headingCount') as HTMLSpanElement;
const settingsLink = document.getElementById('settingsLink') as HTMLAnchorElement;
const domainStatusEl = document.getElementById('domainStatus') as HTMLDivElement;
const domainHintEl = document.getElementById('domainHint') as HTMLDivElement;
const themeGrid = document.getElementById('themeGrid') as HTMLDivElement;

async function init(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url) {
    try {
      const url = new URL(tab.url);
      currentDomain = url.hostname;
      domainEl.textContent = currentDomain;
      domainHintEl.textContent = currentDomain;
    } catch {
      domainEl.textContent = 'unknown';
      domainHintEl.textContent = 'unknown';
    }
  }

  await loadSettings();
  await loadSiteSettings();
  await fetchHeadingCount();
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
  domainStatusEl.textContent = isEnabled ? '已启用' : '已停用';
  toggleEl.title = isGloballyEnabled ? '' : '全局已禁用，请在设置页开启';
}

function applyPopupTheme(theme: PageNavTheme): void {
  document.body.dataset.theme = theme;
}

function renderThemeSelection(): void {
  const chips = themeGrid.querySelectorAll<HTMLButtonElement>('.theme-chip');
  chips.forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.theme === currentTheme);
  });
}

async function fetchHeadingCount(): Promise<void> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
      const response = await chrome.tabs.sendMessage(tab.id, { type: 'GET_HEADING_COUNT' });
      headingCountEl.textContent = String(response?.count || 0);
    }
  } catch {
    headingCountEl.textContent = '0';
  }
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
    try {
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

      setTimeout(fetchHeadingCount, 300);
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
}

void init();
