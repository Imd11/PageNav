import type { PageNavTheme } from './types';

// CSS 类名前缀
export const PREFIX = 'pn';

// 存储键名
export const STORAGE_KEYS = {
  SETTINGS: 'pagenav_settings',
  SITE_SETTINGS: 'pagenav_site_settings',
};

// 触发器配置
export const TRIGGER_CONFIG = {
  WIDTH: 12,
  HEIGHT: 48,
  HOVER_DELAY: 150,
  PANEL_WIDTH: 300,
  PANEL_MIN_WIDTH: 240,
  PANEL_MAX_WIDTH: 400,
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
  panelWidth: 300,
  smoothScroll: true,
  minHeadings: 2,
  autoHideWhenEmpty: true,
  domainBlacklist: [] as string[],
  domainWhitelist: [] as string[],
  activeListMode: 'none' as const,
  theme: 'paper' as const,
  transcriptProvider: 'native' as const,
  transcriptProviderApiKey: '',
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
