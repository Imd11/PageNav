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
  source: 'transcript-service' | 'youtubei-transcript' | 'youtubei-player' | 'watch-html';
  language?: string;
  fallbackLanguage?: string;
  availableLanguages?: string[];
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
export type MembershipPlan = 'free' | 'pro';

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
  preferredTranscriptLanguage: string | null;
}

// 站点级别配置
export interface SiteSettings {
  enabled: boolean;
  domain: string;
}

export interface ExtensionInstallState {
  installId: string;
  trialStartedAt: string;
  trialEndsAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccountState {
  userId: string | null;
  email: string | null;
  displayName: string | null;
  plan: MembershipPlan;
  youtubeAccess: boolean;
  linkedAt: string | null;
  currentPeriodEnd: string | null;
  lastSyncedAt: string | null;
}

export interface AccountSessionState {
  accessToken: string | null;
  refreshToken: string | null;
  expiresAt: number | null;
  userId: string | null;
  updatedAt: string | null;
}

export interface MembershipSnapshot {
  install: ExtensionInstallState;
  account: AccountState;
  isTrialActive: boolean;
  remainingTrialDays: number;
}

export interface WebSessionPayload {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: number | null;
  userId?: string | null;
}

export interface PreparedPageSource {
  title: string;
  markdown: string;
  textContent: string;
  fileName: string;
  sourceUrl: string;
  createdAt: number;
  sourceType: 'article' | 'transcript';
}

export interface NotebookLmNotebookSummary {
  id: string;
  name: string;
  sources: number;
  emoji: string;
}

export type HostedChatTarget = 'chatgpt' | 'claude' | 'gemini' | 'grok';

export type NotebookLmTarget =
  | { mode: 'create'; notebookTitle?: string }
  | { mode: 'existing'; notebookId: string };

// 消息类型
export type MessageType =
  | { type: 'GET_SETTINGS' }
  | { type: 'SET_SETTINGS'; payload: Partial<PageNavSettings> }
  | { type: 'GET_SITE_SETTINGS'; payload: { domain: string } }
  | { type: 'SET_SITE_SETTINGS'; payload: SiteSettings }
  | { type: 'DOWNLOAD_MARKDOWN'; payload: { markdown: string; fileName: string } }
  | { type: 'FETCH_TEXT'; payload: { url: string } }
  | { type: 'GET_YOUTUBE_TRANSCRIPT'; payload: { videoId: string; preferredLanguage?: string } }
  | { type: 'GET_HEADING_COUNT' }
  | { type: 'GET_ANALYSIS_RESULT'; payload: { tabId: number } }
  | { type: 'REFRESH_OUTLINE' }
  | { type: 'TOGGLE_OUTLINE_PANEL' }
  | { type: 'GET_MEMBERSHIP_STATE' }
  | { type: 'SET_ACCOUNT_STATE'; payload: Partial<AccountState> }
  | { type: 'CLEAR_ACCOUNT_STATE' }
  | { type: 'SYNC_ACCOUNT_FROM_WEB_SESSION'; payload: WebSessionPayload }
  | { type: 'GET_NOTEBOOKLM_NOTEBOOKS' }
  | { type: 'SEND_TO_NOTEBOOKLM'; payload: { target: NotebookLmTarget; source: PreparedPageSource } }
  | {
      type: 'SEND_TO_HOSTED_CHAT';
      payload: { target: HostedChatTarget; source: PreparedPageSource };
    };

export interface MessageResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

// 默认设置
export const DEFAULT_SETTINGS: PageNavSettings = {
  enabled: true,
  triggerMode: 'hover',
  panelWidth: 370,
  smoothScroll: true,
  minHeadings: 2,
  autoHideWhenEmpty: true,
  domainBlacklist: [],
  domainWhitelist: [],
  activeListMode: 'none',
  theme: 'paper',
  preferredTranscriptLanguage: null,
};
