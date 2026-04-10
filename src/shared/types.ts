// 目录节点
export interface OutlineItem {
  id: string;
  text: string;
  level: number;
  anchorId: string;
  index: number;
  elementPath?: string;
  element?: Element;
  top?: number;
  visible?: boolean;
  startTime?: number;
  endTime?: number;
  timestampLabel?: string;
}

export type PageNavContentMode = 'outline' | 'transcript';

export interface TranscriptCueData {
  startTime: number;
  endTime: number;
  text: string;
}

export interface YouTubeTranscriptData {
  cues: TranscriptCueData[];
  source: 'youtubei-transcript' | 'youtubei-player' | 'watch-html';
  diagnostics?: string[];
}

// 页面分析结果
export interface OutlineAnalysisResult {
  pageTitle: string;
  containerSelectorHint?: string;
  scrollContainerType: 'window' | 'element';
  scrollContainerSelector?: string;
  items: OutlineItem[];
  mode?: PageNavContentMode;
  source: 'native-headings' | 'role-heading' | 'heuristic';
  adaptedBy?: string;
  diagnostics?: string[];
}

export type PageNavTheme = 'paper' | 'linen' | 'graphite' | 'midnight';
export type RuleListMode = 'none' | 'blacklist' | 'whitelist';
export type TranscriptProviderMode = 'native' | 'supadata';

// 用户设置
export interface PageNavSettings {
  enabled: boolean;
  triggerMode: 'hover' | 'click';
  panelWidth: number;
  smoothScroll: boolean;
  minHeadings: number;
  autoHideWhenEmpty: boolean;
  domainBlacklist: string[];
  domainWhitelist: string[];
  activeListMode: RuleListMode;
  theme: PageNavTheme;
  transcriptProvider: TranscriptProviderMode;
  transcriptProviderApiKey: string;
}

// 站点级别配置
export interface SiteSettings {
  enabled: boolean;
  domain: string;
}

// 消息类型
export type MessageType =
  | { type: 'GET_SETTINGS' }
  | { type: 'SET_SETTINGS'; payload: Partial<PageNavSettings> }
  | { type: 'GET_SITE_SETTINGS'; payload: { domain: string } }
  | { type: 'SET_SITE_SETTINGS'; payload: SiteSettings }
  | { type: 'DOWNLOAD_MARKDOWN'; payload: { markdown: string; fileName: string } }
  | { type: 'FETCH_TEXT'; payload: { url: string } }
  | { type: 'GET_YOUTUBE_TRANSCRIPT'; payload: { videoId: string } }
  | { type: 'GET_HEADING_COUNT' }
  | { type: 'GET_ANALYSIS_RESULT'; payload: { tabId: number } }
  | { type: 'REFRESH_OUTLINE' }
  | { type: 'TOGGLE_OUTLINE_PANEL' };

export interface MessageResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

// 默认设置
export const DEFAULT_SETTINGS: PageNavSettings = {
  enabled: true,
  triggerMode: 'hover',
  panelWidth: 300,
  smoothScroll: true,
  minHeadings: 2,
  autoHideWhenEmpty: true,
  domainBlacklist: [],
  domainWhitelist: [],
  activeListMode: 'none',
  theme: 'paper',
  transcriptProvider: 'native',
  transcriptProviderApiKey: '',
};
