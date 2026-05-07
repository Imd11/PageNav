import type { PageNavTheme } from './types';

// CSS 类名前缀
export const PREFIX = 'pn';

// 存储键名
export const STORAGE_KEYS = {
  SETTINGS: 'pagenav_settings',
  SITE_SETTINGS: 'pagenav_site_settings',
  INSTALL_STATE: 'pagenav_install_state',
  ACCOUNT_STATE: 'pagenav_account_state',
  ACCOUNT_SESSION: 'pagenav_account_session',
  YOUTUBE_TRANSCRIPT_CACHE: 'pagenav_youtube_transcript_cache',
};

export const TRIAL_CONFIG = {
  DURATION_DAYS: 3,
};

export const PAGE_URLS = {
  HOME: 'https://pagenav.aixien.com',
  LOGIN: 'https://pagenav.aixien.com/login',
  ACCOUNT: 'https://pagenav.aixien.com/account',
};

export const LANDING_PAGE_ORIGINS = [
  'https://pagenav.aixien.com',
  'https://pagenav-landing.vercel.app',
];

export const SUPABASE_CONFIG = {
  URL: 'https://lceekojskkstfwnvivyv.supabase.co',
  ANON_KEY:
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxjZWVrb2pza2tzdGZ3bnZpdnl2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYwMDIxMDgsImV4cCI6MjA5MTU3ODEwOH0.nrK2IcFCrMys2eMosCOIRE38OUp2OOA2rQKmRr3vNco',
};

export const ACCOUNT_SYNC_CONFIG = {
  POPUP_REFRESH_INTERVAL_MS: 15 * 60 * 1000,
  YOUTUBE_REFRESH_INTERVAL_MS: 5 * 60 * 1000,
  MEMBERSHIP_MAX_STALE_MS: 24 * 60 * 60 * 1000,
  PERIOD_END_GRACE_MS: 24 * 60 * 60 * 1000,
  TOKEN_REFRESH_BUFFER_SECONDS: 90,
};

// 触发器配置
export const TRIGGER_CONFIG = {
  WIDTH: 12,
  HEIGHT: 48,
  HOVER_DELAY: 150,
  PANEL_WIDTH: 370,
  PANEL_MIN_WIDTH: 370,
  PANEL_MAX_WIDTH: 370,
};

// 动画配置
export const ANIMATION_CONFIG = {
  DURATION: 200,
  EASING: 'ease-out',
};

// 观察器配置
export const OBSERVER_CONFIG = {
  DEBOUNCE_DELAY: 300,
  MUTATION_THRESHOLD: 3,
};

// 页面稳定性观察配置
export const STABILITY_CONFIG = {
  SCAN_INTERVAL: 500,
  MAX_SCAN_CYCLES: 14,
  STABLE_CYCLES_REQUIRED: 3,
  LOAD_RESCAN_DELAY: 250,
};

// 标题层级配置
export const HEADING_LEVELS = [1, 2, 3, 4, 5, 6];
export const MAX_OUTLINE_LEVEL = 3;

// 内容容器识别关键词
export const CONTAINER_KEYWORDS = {
  POSITIVE: [
    'content',
    'article',
    'post',
    'doc',
    'docs',
    'markdown',
    'prose',
    'main',
    'body',
    'entry',
    'text',
    'blog',
  ],
  NEGATIVE: [
    'sidebar',
    'nav',
    'menu',
    'footer',
    'comment',
    'related',
    'recommend',
    'advert',
    'ad-',
    'popup',
    'modal',
    'header',
    'toolbar',
    'social',
  ],
};

// 滚动偏移检测
export const SCROLL_CONFIG = {
  TOP_OFFSET: 80,
  BOTTOM_THRESHOLD: 100,
};

// 默认设置
export const DEFAULT_SETTINGS = {
  enabled: true,
  triggerMode: 'hover' as const,
  panelWidth: 370,
  smoothScroll: true,
  minHeadings: 2,
  autoHideWhenEmpty: true,
  domainBlacklist: [] as string[],
  domainWhitelist: [] as string[],
  activeListMode: 'none' as const,
  theme: 'paper' as const,
  preferredTranscriptLanguage: null as string | null,
};

export const THEME_OPTIONS: Array<{
  value: PageNavTheme;
  mode: 'light' | 'dark';
}> = [
  { value: 'paper', mode: 'light' },
  { value: 'linen', mode: 'light' },
  { value: 'graphite', mode: 'dark' },
  { value: 'midnight', mode: 'dark' },
];
