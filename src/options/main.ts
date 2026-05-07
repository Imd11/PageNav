import type { PageNavSettings, PageNavTheme, RuleListMode } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/constants';
import { getMessage, localizeDocument } from '../shared/i18n';
import { normalizeTranscriptLanguageTag } from '../shared/transcript-language';

let settings: PageNavSettings = { ...DEFAULT_SETTINGS };

const enabledToggle = document.getElementById('enabledToggle') as HTMLDivElement;
const blacklistRow = document.getElementById('blacklistRow') as HTMLDivElement;
const whitelistRow = document.getElementById('whitelistRow') as HTMLDivElement;
const blacklistOption = document.getElementById('blacklistOption') as HTMLButtonElement;
const whitelistOption = document.getElementById('whitelistOption') as HTMLButtonElement;
const blacklistToggle = document.getElementById('blacklistToggle') as HTMLDivElement;
const whitelistToggle = document.getElementById('whitelistToggle') as HTMLDivElement;
const shortcutValue = document.getElementById('shortcutValue') as HTMLSpanElement;
const shortcutSettingsBtn = document.getElementById('shortcutSettingsBtn') as HTMLButtonElement;
const shortcutStatusHint = document.getElementById('shortcutStatusHint') as HTMLSpanElement;
const preferredTranscriptLanguageSelect = document.getElementById(
  'preferredTranscriptLanguage'
) as HTMLSelectElement;
const listEditorSection = document.getElementById('listEditorSection') as HTMLDivElement;
const domainListFields = document.getElementById('domainListFields') as HTMLDivElement;
const saveBtn = document.getElementById('saveBtn') as HTMLButtonElement;
const saveIndicator = document.getElementById('saveIndicator') as HTMLSpanElement;
const resetBtn = document.getElementById('resetBtn') as HTMLButtonElement;
const toast = document.getElementById('toast') as HTMLDivElement;
const versionBtn = document.getElementById('versionBtn') as HTMLButtonElement;
let blacklistEntries: string[] = [''];
let whitelistEntries: string[] = [''];
let blacklistErrors = new Map<number, string>();
let whitelistErrors = new Map<number, string>();
let shortcutDisplay = '';
let hasUnsavedChanges = false;

const TRANSCRIPT_LANGUAGE_OPTIONS = [
  ['en', 'English'],
  ['zh-Hans', '简体中文'],
  ['zh-Hant', '中文（繁體）'],
  ['ja', '日本語'],
  ['ko', '한국어'],
  ['es', 'Español'],
  ['fr', 'Français'],
  ['de', 'Deutsch'],
  ['it', 'Italiano'],
  ['pt', 'Português'],
  ['ru', 'Русский'],
  ['ar', 'العربية'],
  ['hi', 'हिन्दी'],
  ['id', 'Bahasa Indonesia'],
  ['th', 'ไทย'],
  ['vi', 'Tiếng Việt'],
  ['tr', 'Türkçe'],
  ['nl', 'Nederlands'],
  ['pl', 'Polski'],
] as const;

localizeDocument();

async function init(): Promise<void> {
  await Promise.all([loadSettings(), loadShortcutBinding()]);
  renderSettings();
  bindEvents();
  markToggleTransitionsReady();
  renderVersionLine();
}

function renderVersionLine(): void {
  const version = chrome.runtime.getManifest().version;
  versionBtn.textContent = `v${version}`;
  const label = getMessage('optionsVersionAriaLabel', undefined, 'View changelog');
  versionBtn.setAttribute('aria-label', label);
  versionBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/changelog/index.html') });
  });
}

async function loadSettings(): Promise<void> {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
    if (response.success && response.data) {
      settings = { ...DEFAULT_SETTINGS, ...response.data };
    }
  } catch (e) {
    console.error('Failed to load settings:', e);
  }
}

function renderSettings(): void {
  updateToggle(enabledToggle, settings.enabled);
  applyOptionsTheme(settings.theme);
  renderPreferredTranscriptLanguage();
  renderShortcutState();
  blacklistEntries = settings.domainBlacklist.length > 0 ? [...settings.domainBlacklist] : [''];
  whitelistEntries = settings.domainWhitelist.length > 0 ? [...settings.domainWhitelist] : [''];
  updateModeOptions();
  renderActiveListEditor();
  setDirtyState(false);
}

function updateToggle(el: HTMLDivElement, active: boolean): void {
  el.classList.toggle('active', active);
}

function handleToggleClick(el: HTMLDivElement): boolean {
  const isActive = el.classList.contains('active');
  updateToggle(el, !isActive);
  return !isActive;
}

function setDirtyState(nextValue: boolean): void {
  hasUnsavedChanges = nextValue;
  saveIndicator.hidden = !hasUnsavedChanges;
}

function applyOptionsTheme(theme: PageNavTheme): void {
  document.body.dataset.theme = theme;
}

function detectBrowserTranscriptLanguage(): string {
  const primary = navigator.languages?.[0] || navigator.language || 'en';
  return normalizeTranscriptLanguageTag(primary) || 'en';
}

function renderPreferredTranscriptLanguage(): void {
  const value =
    normalizeTranscriptLanguageTag(settings.preferredTranscriptLanguage) ||
    detectBrowserTranscriptLanguage();
  preferredTranscriptLanguageSelect.innerHTML = '';

  const hasCurrentValue = TRANSCRIPT_LANGUAGE_OPTIONS.some(([language]) => language === value);
  const options = hasCurrentValue
    ? TRANSCRIPT_LANGUAGE_OPTIONS
    : ([[value, value], ...TRANSCRIPT_LANGUAGE_OPTIONS] as ReadonlyArray<readonly [string, string]>);

  options.forEach(([language, label]) => {
    const option = document.createElement('option');
    option.value = language;
    option.textContent = label;
    preferredTranscriptLanguageSelect.appendChild(option);
  });

  preferredTranscriptLanguageSelect.value = value;
  settings.preferredTranscriptLanguage = value;
}

function getActiveListMode(): RuleListMode {
  return settings.activeListMode;
}

function setActiveListMode(mode: RuleListMode): void {
  settings.activeListMode = mode;
}

function toggleListMode(mode: Exclude<RuleListMode, 'none'>): void {
  setActiveListMode(getActiveListMode() === mode ? 'none' : mode);
  updateModeOptions();
  renderActiveListEditor();
  setDirtyState(true);
}

function updateModeOptions(): void {
  const activeMode = getActiveListMode();
  syncModeOption(blacklistOption, blacklistToggle, activeMode === 'blacklist', activeMode);
  syncModeOption(whitelistOption, whitelistToggle, activeMode === 'whitelist', activeMode);
  blacklistRow.hidden = false;
  whitelistRow.hidden = activeMode === 'blacklist';
}

function syncModeOption(
  option: HTMLButtonElement,
  toggle: HTMLDivElement,
  isActive: boolean,
  activeMode: RuleListMode
): void {
  updateToggle(toggle, isActive);
  option.classList.toggle('is-active', isActive);
  option.classList.toggle('is-muted', activeMode !== 'none' && !isActive);
}

function markToggleTransitionsReady(): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      [enabledToggle, blacklistToggle, whitelistToggle].forEach((toggle) => {
        toggle.classList.remove('is-pending');
        toggle.classList.add('transitions-ready');
      });
    });
  });
}

function collectSettings(): PageNavSettings {
  const blacklistResult = collectDomainList(blacklistEntries);
  const whitelistResult = collectDomainList(whitelistEntries);
  blacklistErrors = blacklistResult.errors;
  whitelistErrors = whitelistResult.errors;

  return {
    ...settings,
    enabled: enabledToggle.classList.contains('active'),
    domainBlacklist: blacklistResult.values,
    domainWhitelist: whitelistResult.values,
    activeListMode: getActiveListMode(),
    preferredTranscriptLanguage:
      normalizeTranscriptLanguageTag(preferredTranscriptLanguageSelect.value) ||
      detectBrowserTranscriptLanguage(),
  };
}

function collectDomainList(entries: string[]): {
  values: string[];
  errors: Map<number, string>;
} {
  const values: string[] = [];
  const errors = new Map<number, string>();

  entries.forEach((entry, index) => {
    const normalized = normalizeDomainEntry(entry);
    if (!normalized) {
      return;
    }

    if (normalized.error) {
      errors.set(index, normalized.error);
      return;
    }

    values.push(normalized.value);
  });

  return { values, errors };
}

function renderActiveListEditor(focusIndex?: number): void {
  const mode = getActiveListMode();
  if (mode === 'none') {
    listEditorSection.hidden = true;
    domainListFields.innerHTML = '';
    return;
  }

  listEditorSection.hidden = false;
  domainListFields.innerHTML = '';
  const entries = getEntriesForMode(mode);
  const errors = getErrorsForMode(mode);

  entries.forEach((entry, index) => {
    const item = document.createElement('div');
    item.className = 'domain-item';

    const field = document.createElement('div');
    field.className = 'domain-field';

    const input = document.createElement('input');
    input.className = 'input';
    input.type = 'text';
    input.value = entry;
    input.placeholder = getMessage('optionsDomainInputPlaceholder', undefined, 'example.com');
    input.autocapitalize = 'off';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.addEventListener('input', () => {
      entries[index] = input.value;
      setDirtyState(true);
      if (errors.has(index)) {
        errors.delete(index);
        renderActiveListEditor(index);
      }
    });

    if (errors.has(index)) {
      input.classList.add('invalid');
    }

    const error = document.createElement('div');
    error.className = 'field-error';
    error.textContent = errors.get(index) || '';
    field.append(input, error);

    const actions = document.createElement('div');
    actions.className = 'domain-actions';

    if (entries.length > 1 && index > 0) {
      actions.appendChild(
        createDomainActionButton('−', 'optionsRemoveDomain', 'Remove site', () => {
          entries.splice(index, 1);
          setDirtyState(true);
          renderActiveListEditor(Math.max(0, index - 1));
        })
      );
    } else {
      actions.appendChild(createDomainActionPlaceholder());
    }

    actions.appendChild(
      createDomainActionButton('+', 'optionsAddDomain', 'Add site', () => {
        entries.splice(index + 1, 0, '');
        setDirtyState(true);
        renderActiveListEditor(index + 1);
      })
    );

    item.append(field, actions);
    domainListFields.appendChild(item);
  });

  if (typeof focusIndex === 'number') {
    const inputs = domainListFields.querySelectorAll<HTMLInputElement>('input');
    const target = inputs[focusIndex];
    if (target) {
      target.focus();
      target.setSelectionRange(target.value.length, target.value.length);
    }
  }
}

function getEntriesForMode(mode: Exclude<RuleListMode, 'none'>): string[] {
  return mode === 'blacklist' ? blacklistEntries : whitelistEntries;
}

function getErrorsForMode(mode: Exclude<RuleListMode, 'none'>): Map<number, string> {
  return mode === 'blacklist' ? blacklistErrors : whitelistErrors;
}

function createDomainActionButton(
  symbol: string,
  messageKey: string,
  fallbackLabel: string,
  onClick: () => void
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'domain-action';
  button.textContent = symbol;
  const label = getMessage(messageKey, undefined, fallbackLabel);
  button.setAttribute('aria-label', label);
  button.setAttribute('title', label);
  button.addEventListener('click', onClick);
  return button;
}

function createDomainActionPlaceholder(): HTMLSpanElement {
  const placeholder = document.createElement('span');
  placeholder.className = 'domain-action placeholder';
  placeholder.setAttribute('aria-hidden', 'true');
  placeholder.textContent = '−';
  return placeholder;
}

function normalizeDomainEntry(raw: string): { value: string; error?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  if (/\s/.test(trimmed)) {
    return {
      value: trimmed,
      error: getMessage(
        'optionsInvalidDomain',
        undefined,
        'Enter a valid domain, for example example.com.'
      ),
    };
  }

  try {
    const candidate = hasScheme(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(candidate);
    const hostname = url.hostname.toLowerCase();

    if (!isValidHostname(hostname)) {
      throw new Error('Invalid hostname');
    }

    return { value: hostname };
  } catch {
    return {
      value: trimmed,
      error: getMessage(
        'optionsInvalidDomain',
        undefined,
        'Enter a valid domain, for example example.com.'
      ),
    };
  }
}

function hasScheme(value: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
}

function isValidHostname(hostname: string): boolean {
  if (!hostname) {
    return false;
  }

  if (hostname === 'localhost') {
    return true;
  }

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) {
    return hostname.split('.').every((segment) => {
      const value = Number(segment);
      return value >= 0 && value <= 255;
    });
  }

  const labels = hostname.split('.');
  if (labels.length < 2) {
    return false;
  }

  return labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

async function loadShortcutBinding(): Promise<void> {
  try {
    const commands = await chrome.commands.getAll();
    const toggleCommand = commands.find((command) => command.name === 'toggle-outline-panel');
    shortcutDisplay = formatShortcut(toggleCommand?.shortcut || '');
  } catch (e) {
    console.error('Failed to load shortcuts:', e);
    shortcutDisplay = '';
  }
}

function getShortcutSettingsUrl(): string {
  return navigator.userAgent.includes('Edg/')
    ? 'edge://extensions/shortcuts'
    : 'chrome://extensions/shortcuts';
}

function formatShortcut(shortcut: string): string {
  if (!shortcut) {
    return '';
  }

  const labels: Record<string, string> = {
    Ctrl: 'Ctrl',
    Command: 'Command',
    Shift: 'Shift',
    Alt: 'Alt',
    Option: 'Option',
    MacCtrl: 'Control',
  };

  return shortcut
    .split('+')
    .map((part) => labels[part] || part)
    .join(' + ');
}

function renderShortcutState(): void {
  if (!shortcutDisplay) {
    shortcutValue.hidden = true;
    shortcutValue.textContent = '';
    shortcutStatusHint.hidden = false;
    shortcutStatusHint.textContent = getMessage(
      'optionsShortcutUnassigned',
      undefined,
      'No shortcut is currently assigned.'
    );
    return;
  }

  shortcutValue.hidden = false;
  shortcutValue.textContent = shortcutDisplay;
  shortcutStatusHint.hidden = true;
  shortcutStatusHint.textContent = '';
}

async function saveSettings(): Promise<void> {
  try {
    const newSettings = collectSettings();
    if (blacklistErrors.size > 0 || whitelistErrors.size > 0) {
      if (blacklistErrors.size > 0) {
        setActiveListMode('blacklist');
      } else if (whitelistErrors.size > 0) {
        setActiveListMode('whitelist');
      }
      updateModeOptions();
      renderActiveListEditor();
      showToast(
        getMessage(
          'optionsToastInvalidDomains',
          undefined,
          'Fix invalid sites before saving.'
        )
      );
      return;
    }

    await chrome.runtime.sendMessage({
      type: 'SET_SETTINGS',
      payload: newSettings,
    });
    settings = newSettings;
    blacklistEntries = newSettings.domainBlacklist.length > 0 ? [...newSettings.domainBlacklist] : [''];
    whitelistEntries = newSettings.domainWhitelist.length > 0 ? [...newSettings.domainWhitelist] : [''];
    blacklistErrors = new Map();
    whitelistErrors = new Map();
    renderSettings();
    setDirtyState(false);
    showToast(getMessage('optionsToastSaved', undefined, 'Settings saved'));
  } catch (e) {
    console.error('Failed to save settings:', e);
    showToast(getMessage('optionsToastSaveFailed', undefined, 'Failed to save settings'));
  }
}

async function resetSettings(): Promise<void> {
  settings = { ...DEFAULT_SETTINGS };
  blacklistErrors = new Map();
  whitelistErrors = new Map();
  renderSettings();
  await saveSettings();
  showToast(getMessage('optionsToastReset', undefined, 'Reset to default settings'));
}

function showToast(message: string): void {
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => {
    toast.classList.remove('show');
  }, 2000);
}

function bindEvents(): void {
  enabledToggle.addEventListener('click', () => {
    handleToggleClick(enabledToggle);
    setDirtyState(true);
  });
  blacklistOption.addEventListener('click', () => toggleListMode('blacklist'));
  whitelistOption.addEventListener('click', () => toggleListMode('whitelist'));
  preferredTranscriptLanguageSelect.addEventListener('change', () => {
    settings.preferredTranscriptLanguage =
      normalizeTranscriptLanguageTag(preferredTranscriptLanguageSelect.value) ||
      detectBrowserTranscriptLanguage();
    setDirtyState(true);
  });
  saveBtn.addEventListener('click', saveSettings);
  resetBtn.addEventListener('click', resetSettings);

  shortcutSettingsBtn.addEventListener('click', async () => {
    try {
      await chrome.tabs.create({ url: getShortcutSettingsUrl() });
    } catch (e) {
      console.error('Failed to open shortcut settings:', e);
      showToast(
        getMessage(
          'optionsToastShortcutOpenFailed',
          undefined,
          'Open the browser shortcut settings to change the shortcut.'
        )
      );
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') {
      return;
    }

    void loadShortcutBinding().then(() => {
      renderShortcutState();
    });
  });
}

void init();
