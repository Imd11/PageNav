import type {
  AccountState,
  AccountSessionState,
  ExtensionInstallState,
  MembershipSnapshot,
  PageNavSettings,
  RuleListMode,
  SiteSettings,
} from './types';
import { DEFAULT_SETTINGS, STORAGE_KEYS, TRIAL_CONFIG } from './constants';
import { normalizeTranscriptLanguageTag } from './transcript-language';

type StoredSettings = Partial<PageNavSettings> & {
  domainWhitelistMode?: boolean;
};

function detectBrowserTranscriptLanguage(): string {
  const languages = typeof navigator !== 'undefined' ? navigator.languages : null;
  const primary = languages?.[0] || (typeof navigator !== 'undefined' ? navigator.language : '') || 'en';
  return normalizeTranscriptLanguageTag(primary) || 'en';
}

const DEFAULT_ACCOUNT_STATE: AccountState = {
  userId: null,
  email: null,
  displayName: null,
  plan: 'free',
  youtubeAccess: false,
  linkedAt: null,
  currentPeriodEnd: null,
  lastSyncedAt: null,
};

const DEFAULT_ACCOUNT_SESSION_STATE: AccountSessionState = {
  accessToken: null,
  refreshToken: null,
  expiresAt: null,
  userId: null,
  updatedAt: null,
};

/**
 * 存储封装模块
 * 统一管理所有 localStorage 和 chrome.storage 操作
 */
export class Storage {
  private static instance: Storage;

  private constructor() {}

  static getInstance(): Storage {
    if (!Storage.instance) {
      Storage.instance = new Storage();
    }
    return Storage.instance;
  }

  /**
   * 获取全局设置
   */
  async getSettings(): Promise<PageNavSettings> {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
      if (result[STORAGE_KEYS.SETTINGS]) {
        return this.normalizeSettings(result[STORAGE_KEYS.SETTINGS] as StoredSettings);
      }
    } catch (e) {
      console.error('[PageNav] Failed to get settings:', e);
    }
    return DEFAULT_SETTINGS;
  }

  /**
   * 保存全局设置
   */
  async setSettings(settings: Partial<PageNavSettings>): Promise<void> {
    try {
      const current = await this.getSettings();
      await chrome.storage.local.set({
        [STORAGE_KEYS.SETTINGS]: { ...current, ...settings },
      });
    } catch (e) {
      console.error('[PageNav] Failed to set settings:', e);
    }
  }

  /**
   * 获取站点设置
   */
  async getSiteSettings(domain: string): Promise<SiteSettings | null> {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEYS.SITE_SETTINGS);
      const siteSettings = result[STORAGE_KEYS.SITE_SETTINGS] || {};
      return siteSettings[domain] || null;
    } catch (e) {
      console.error('[PageNav] Failed to get site settings:', e);
      return null;
    }
  }

  /**
   * 保存站点设置
   */
  async setSiteSettings(domain: string, settings: Partial<SiteSettings>): Promise<void> {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEYS.SITE_SETTINGS);
      const siteSettings = result[STORAGE_KEYS.SITE_SETTINGS] || {};
      siteSettings[domain] = { ...siteSettings[domain], ...settings, domain };
      await chrome.storage.local.set({
        [STORAGE_KEYS.SITE_SETTINGS]: siteSettings,
      });
    } catch (e) {
      console.error('[PageNav] Failed to set site settings:', e);
    }
  }

  /**
   * 检查域名是否在黑名单中
   */
  async isDomainBlocked(domain: string): Promise<boolean> {
    const settings = await this.getSettings();
    if (settings.activeListMode === 'whitelist') {
      return !settings.domainWhitelist.includes(domain);
    }
    if (settings.activeListMode === 'blacklist') {
      return settings.domainBlacklist.includes(domain);
    }
    return false;
  }

  async ensureInstallState(): Promise<ExtensionInstallState> {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEYS.INSTALL_STATE);
      const existing = result[STORAGE_KEYS.INSTALL_STATE] as ExtensionInstallState | undefined;
      if (existing?.installId && existing.trialStartedAt && existing.trialEndsAt) {
        return existing;
      }
    } catch (e) {
      console.error('[PageNav] Failed to get install state:', e);
    }

    const now = new Date();
    const trialEndsAt = new Date(
      now.getTime() + TRIAL_CONFIG.DURATION_DAYS * 24 * 60 * 60 * 1000
    );
    const installState: ExtensionInstallState = {
      installId: crypto.randomUUID(),
      trialStartedAt: now.toISOString(),
      trialEndsAt: trialEndsAt.toISOString(),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    try {
      await chrome.storage.local.set({
        [STORAGE_KEYS.INSTALL_STATE]: installState,
      });
    } catch (e) {
      console.error('[PageNav] Failed to persist install state:', e);
    }

    return installState;
  }

  async getAccountState(): Promise<AccountState> {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEYS.ACCOUNT_STATE);
      const raw = result[STORAGE_KEYS.ACCOUNT_STATE] as Partial<AccountState> | undefined;
      if (raw) {
        return { ...DEFAULT_ACCOUNT_STATE, ...raw };
      }
    } catch (e) {
      console.error('[PageNav] Failed to get account state:', e);
    }

    return DEFAULT_ACCOUNT_STATE;
  }

  async getAccountSessionState(): Promise<AccountSessionState> {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEYS.ACCOUNT_SESSION);
      const raw = result[STORAGE_KEYS.ACCOUNT_SESSION] as Partial<AccountSessionState> | undefined;
      if (raw) {
        return { ...DEFAULT_ACCOUNT_SESSION_STATE, ...raw };
      }
    } catch (e) {
      console.error('[PageNav] Failed to get account session state:', e);
    }

    return DEFAULT_ACCOUNT_SESSION_STATE;
  }

  async setAccountState(state: Partial<AccountState>): Promise<AccountState> {
    const current = await this.getAccountState();
    const merged: AccountState = {
      ...current,
      ...state,
      lastSyncedAt: new Date().toISOString(),
    };

    try {
      await chrome.storage.local.set({
        [STORAGE_KEYS.ACCOUNT_STATE]: merged,
      });
    } catch (e) {
      console.error('[PageNav] Failed to set account state:', e);
    }

    return merged;
  }

  async setAccountSessionState(
    state: Partial<AccountSessionState>
  ): Promise<AccountSessionState> {
    const current = await this.getAccountSessionState();
    const merged: AccountSessionState = {
      ...current,
      ...state,
      updatedAt: new Date().toISOString(),
    };

    try {
      await chrome.storage.local.set({
        [STORAGE_KEYS.ACCOUNT_SESSION]: merged,
      });
    } catch (e) {
      console.error('[PageNav] Failed to set account session state:', e);
    }

    return merged;
  }

  async clearAccountState(): Promise<void> {
    try {
      await chrome.storage.local.set({
        [STORAGE_KEYS.ACCOUNT_STATE]: DEFAULT_ACCOUNT_STATE,
        [STORAGE_KEYS.ACCOUNT_SESSION]: DEFAULT_ACCOUNT_SESSION_STATE,
      });
    } catch (e) {
      console.error('[PageNav] Failed to clear account state:', e);
    }
  }

  async getMembershipSnapshot(): Promise<MembershipSnapshot> {
    const [install, account] = await Promise.all([
      this.ensureInstallState(),
      this.getAccountState(),
    ]);

    const now = Date.now();
    const trialEndsAt = new Date(install.trialEndsAt).getTime();
    const isTrialActive = Number.isFinite(trialEndsAt) ? trialEndsAt > now : false;
    const remainingTrialDays = isTrialActive
      ? Math.max(1, Math.ceil((trialEndsAt - now) / (24 * 60 * 60 * 1000)))
      : 0;

    return {
      install,
      account,
      isTrialActive,
      remainingTrialDays,
    };
  }

  private normalizeSettings(raw: StoredSettings): PageNavSettings {
    const normalizedSettings: PageNavSettings = {
      ...DEFAULT_SETTINGS,
      ...raw,
      domainBlacklist: normalizeDomainList(raw.domainBlacklist),
      domainWhitelist: normalizeDomainList(raw.domainWhitelist),
      activeListMode: normalizeMode(raw.activeListMode),
      preferredTranscriptLanguage:
        normalizeTranscriptLanguageTag(raw.preferredTranscriptLanguage) ||
        detectBrowserTranscriptLanguage(),
    };

    if (raw.domainWhitelistMode === undefined || normalizedSettings.activeListMode !== 'none') {
      return normalizedSettings;
    }

    const sharedList = normalizeDomainList(raw.domainBlacklist);
    if (raw.domainWhitelistMode) {
      return {
        ...normalizedSettings,
        domainBlacklist: [],
        domainWhitelist: sharedList,
        activeListMode: sharedList.length > 0 ? 'whitelist' : 'none',
      };
    }

    return {
      ...normalizedSettings,
      domainBlacklist: sharedList,
      domainWhitelist: [],
      activeListMode: sharedList.length > 0 ? 'blacklist' : 'none',
    };
  }
}

export const storage = Storage.getInstance();

function normalizeDomainList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((entry): entry is string => typeof entry === 'string');
}

function normalizeMode(value: unknown): RuleListMode {
  if (value === 'blacklist' || value === 'whitelist') {
    return value;
  }

  return 'none';
}
