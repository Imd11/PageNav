import type { PageNavSettings, RuleListMode, SiteSettings } from './types';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from './constants';

type StoredSettings = Partial<PageNavSettings> & {
  domainWhitelistMode?: boolean;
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

  private normalizeSettings(raw: StoredSettings): PageNavSettings {
    const normalizedSettings: PageNavSettings = {
      ...DEFAULT_SETTINGS,
      ...raw,
      domainBlacklist: normalizeDomainList(raw.domainBlacklist),
      domainWhitelist: normalizeDomainList(raw.domainWhitelist),
      activeListMode: normalizeMode(raw.activeListMode),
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
