import type {
  HostedChatTarget,
  NotebookLmNotebookSummary,
  NotebookLmTarget,
  PageNavSettings,
  OutlineItem,
  OutlineAnalysisResult,
  PageNavContentMode,
  PreparedPageSource,
  SiteSettings,
} from '../../shared/types';
import { OBSERVER_CONFIG, PAGE_URLS, STABILITY_CONFIG } from '../../shared/constants';
import { escapeHtml } from '../../shared/dom';
import { debounce } from '../../shared/dom';
import { isExtensionContextError, safeRuntimeSendMessage } from '../../shared/extension-context';
import { getMessage } from '../../shared/i18n';
import { logger } from '../../shared/log';
import {
  normalizeTranscriptLanguageTag,
  transcriptLanguagesCompatible,
} from '../../shared/transcript-language';
import { UIShell } from '../ui/shell';
import { OutlineAnalyzer } from '../outline/analyzer';
import { ScrollTracker } from '../scroll/tracker';
import { TranscriptTracker } from '../youtube/tracker';
import { YouTubeTranscriptAdapter } from '../youtube/transcript';
import { articleToMarkdown, fetchArticleFromCurrentPage } from '../export/article-extractor';
import { buildDocumentBaseName, slugify } from '../export/files';

function formatTranscriptTimestamp(seconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainder = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
  }

  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function buildTranscriptMarkdown(title: string, items: OutlineItem[]): string {
  const lines = items
    .map((item) => {
      const timestamp =
        item.timestampLabel ||
        (typeof item.startTime === 'number' ? formatTranscriptTimestamp(item.startTime) : '');
      const text = item.text.trim();
      if (!timestamp || !text) {
        return null;
      }

      return `- ${timestamp} ${text}`;
    })
    .filter((line): line is string => Boolean(line));

  return [`# ${title}`, '', ...lines].join('\n').trim();
}

const TRANSCRIPT_LANGUAGE_LABELS: Record<string, { label: string; shortLabel: string }> = {
  zh: { label: '中文', shortLabel: '中文' },
  'zh-hans': { label: '简体中文', shortLabel: '简中' },
  'zh-cn': { label: '简体中文', shortLabel: '简中' },
  'zh-sg': { label: '简体中文', shortLabel: '简中' },
  'zh-hant': { label: '中文（繁體）', shortLabel: '繁中' },
  'zh-tw': { label: '中文（繁體）', shortLabel: '繁中' },
  'zh-hk': { label: '中文（繁體）', shortLabel: '繁中' },
  en: { label: 'English', shortLabel: 'EN' },
  'en-us': { label: 'English (US)', shortLabel: 'EN' },
  'en-gb': { label: 'English (UK)', shortLabel: 'EN' },
  'en-in': { label: 'English (India)', shortLabel: 'EN' },
  es: { label: 'Español', shortLabel: 'ES' },
  'es-es': { label: 'Español (España)', shortLabel: 'ES' },
  'es-mx': { label: 'Español (México)', shortLabel: 'ES' },
  'es-419': { label: 'Español (Latinoamérica)', shortLabel: 'ES' },
  pt: { label: 'Português', shortLabel: 'PT' },
  'pt-br': { label: 'Português (Brasil)', shortLabel: 'PT' },
  'pt-pt': { label: 'Português (Portugal)', shortLabel: 'PT' },
  fr: { label: 'Français', shortLabel: 'FR' },
  'fr-ca': { label: 'Français (Canada)', shortLabel: 'FR' },
  de: { label: 'Deutsch', shortLabel: 'DE' },
  it: { label: 'Italiano', shortLabel: 'IT' },
  ja: { label: '日本語', shortLabel: 'JA' },
  ko: { label: '한국어', shortLabel: 'KO' },
  ru: { label: 'Русский', shortLabel: 'RU' },
  ar: { label: 'العربية', shortLabel: 'AR' },
  hi: { label: 'हिन्दी', shortLabel: 'HI' },
  bn: { label: 'বাংলা', shortLabel: 'BN' },
  id: { label: 'Bahasa Indonesia', shortLabel: 'ID' },
  th: { label: 'ไทย', shortLabel: 'TH' },
  vi: { label: 'Tiếng Việt', shortLabel: 'VI' },
  tr: { label: 'Türkçe', shortLabel: 'TR' },
  pl: { label: 'Polski', shortLabel: 'PL' },
  uk: { label: 'Українська', shortLabel: 'UK' },
  nl: { label: 'Nederlands', shortLabel: 'NL' },
  he: { label: 'עברית', shortLabel: 'HE' },
  fa: { label: 'فارسی', shortLabel: 'FA' },
  ur: { label: 'اردو', shortLabel: 'UR' },
  ta: { label: 'தமிழ்', shortLabel: 'TA' },
  te: { label: 'తెలుగు', shortLabel: 'TE' },
  ml: { label: 'മലയാളം', shortLabel: 'ML' },
  kn: { label: 'ಕನ್ನಡ', shortLabel: 'KN' },
  gu: { label: 'ગુજરાતી', shortLabel: 'GU' },
  mr: { label: 'मराठी', shortLabel: 'MR' },
  pa: { label: 'ਪੰਜਾਬੀ', shortLabel: 'PA' },
  ro: { label: 'Română', shortLabel: 'RO' },
  cs: { label: 'Čeština', shortLabel: 'CS' },
  hu: { label: 'Magyar', shortLabel: 'HU' },
  sv: { label: 'Svenska', shortLabel: 'SV' },
  fi: { label: 'Suomi', shortLabel: 'FI' },
  da: { label: 'Dansk', shortLabel: 'DA' },
  no: { label: 'Norsk', shortLabel: 'NO' },
  el: { label: 'Ελληνικά', shortLabel: 'EL' },
  ms: { label: 'Bahasa Melayu', shortLabel: 'MS' },
  fil: { label: 'Filipino', shortLabel: 'FIL' },
  tl: { label: 'Tagalog', shortLabel: 'TL' },
};

function normalizeTranscriptLanguageCode(language: string): string {
  return (normalizeTranscriptLanguageTag(language) || language.trim()).toLowerCase();
}

function transcriptLanguagesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  return transcriptLanguagesCompatible(a, b);
}

function formatTranscriptLanguageLabel(language: string): { label: string; shortLabel: string } {
  const normalized = normalizeTranscriptLanguageCode(language);
  const base = normalized.split('-')[0];

  return TRANSCRIPT_LANGUAGE_LABELS[normalized] || TRANSCRIPT_LANGUAGE_LABELS[base] || {
    label: language.trim(),
    shortLabel: base.toUpperCase(),
  };
}

/**
 * 页面变化观察器
 * 监听 DOM 变化和 SPA 路由变化
 */
class PageObserver {
  private observer: MutationObserver | null = null;
  private onChange?: () => void;
  private originalPushState: History['pushState'] | null = null;
  private originalReplaceState: History['replaceState'] | null = null;
  private popstateHandler: (() => void) | null = null;

  constructor(onChange?: () => void) {
    this.onChange = onChange;
  }

  /**
   * 初始化观察器
   */
  init(): void {
    // 创建 MutationObserver
    this.observer = new MutationObserver(
      debounce(() => {
        this.handleMutation();
      }, OBSERVER_CONFIG.DEBOUNCE_DELAY)
    );

    // 开始观察
    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    if (document.head) {
      this.observer.observe(document.head, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
      });
    }

    // 监听 SPA 路由变化
    this.initRouterListener();
  }

  /**
   * 处理 DOM 变化
   */
  private handleMutation(): void {
    this.onChange?.();
  }

  /**
   * 监听 SPA 路由变化
   */
  private initRouterListener(): void {
    if (!this.originalPushState) {
      this.originalPushState = history.pushState.bind(history);
    }
    if (!this.originalReplaceState) {
      this.originalReplaceState = history.replaceState.bind(history);
    }

    // 监听 pushState/replaceState
    history.pushState = (...args) => {
      this.originalPushState?.(...args);
      setTimeout(() => this.onChange?.(), 300);
    };

    history.replaceState = (...args) => {
      this.originalReplaceState?.(...args);
      setTimeout(() => this.onChange?.(), 300);
    };

    // 监听 popstate
    this.popstateHandler = () => {
      setTimeout(() => this.onChange?.(), 300);
    };
    window.addEventListener('popstate', this.popstateHandler);
  }

  /**
   * 更新标题计数
   */
  /**
   * 销毁观察器
   */
  destroy(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    if (this.originalPushState) {
      history.pushState = this.originalPushState;
      this.originalPushState = null;
    }

    if (this.originalReplaceState) {
      history.replaceState = this.originalReplaceState;
      this.originalReplaceState = null;
    }

    if (this.popstateHandler) {
      window.removeEventListener('popstate', this.popstateHandler);
      this.popstateHandler = null;
    }
  }
}

/**
 * PageNav 主运行时
 * 协调 UI、分析器和滚动跟踪器
 */
export class PageNavRuntime {
  private ui: UIShell;
  private analyzer: OutlineAnalyzer;
  private tracker: ScrollTracker;
  private transcriptTracker: TranscriptTracker;
  private observer: PageObserver;
  private youtubeTranscript: YouTubeTranscriptAdapter;
  private settings: PageNavSettings;
  private siteSettings: SiteSettings | null = null;
  private isInitialized = false;
  private scanTimer: number | null = null;
  private scanCycles = 0;
  private stableCycles = 0;
  private lastSnapshot = '';
  private loadHandler: (() => void) | null = null;
  private visibilityHandler: (() => void) | null = null;
  private isDownloading = false;
  private isSendingToShareTarget = false;
  private currentMode: PageNavContentMode = 'outline';
  private currentItems: OutlineItem[] = [];
  private lastRenderedOutlineSignature: string | null = null;
  private lastOutlineTrackerSignature: string | null = null;
  private lastTranscriptTrackerSignature: string | null = null;
  private preparedPageSourcePromise: Promise<PreparedPageSource | null> | null = null;
  private preparedPageSourceUrl: string | null = null;
  private notebookLmNotebooks: NotebookLmNotebookSummary[] = [];
  private isNotebookLmListLoading = false;
  private hasLoadedNotebookLmList = false;
  private notebookLmListError: string | null = null;

  constructor() {
    this.ui = new UIShell();
    this.analyzer = new OutlineAnalyzer();
    this.tracker = new ScrollTracker((item) => {
      if (!this.isInitialized || this.currentMode !== 'outline') return;
      this.ui.setActiveItem(item?.anchorId ?? '', { revealMode: item ? undefined : 'none' });
    });
    this.transcriptTracker = new TranscriptTracker((item) => {
      if (item) {
        this.ui.setActiveItem(item.anchorId);
      }
    });
    this.observer = new PageObserver(() => {
      this.startStabilityScan('mutation');
    });
    this.youtubeTranscript = new YouTubeTranscriptAdapter(() => {
      this.startStabilityScan('youtube-transcript-ready');
    });
    this.settings = {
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
  }

  /**
   * 初始化
   */
  async init(): Promise<void> {
    await this.syncState();
  }

  /**
   * 加载设置
   */
  private async loadSettings(): Promise<void> {
    try {
      const [settingsResponse, siteSettingsResponse] = await Promise.all([
        safeRuntimeSendMessage<{ success?: boolean; data?: Partial<PageNavSettings> }>({
          type: 'GET_SETTINGS',
        }),
        safeRuntimeSendMessage<{ success?: boolean; data?: SiteSettings | null }>({
          type: 'GET_SITE_SETTINGS',
          payload: { domain: window.location.hostname },
        }),
      ]);

      if (settingsResponse.success && settingsResponse.data) {
        this.settings = { ...this.settings, ...settingsResponse.data };
        this.youtubeTranscript.setConfiguredPreferredLanguage(
          this.settings.preferredTranscriptLanguage
        );
      }

      if (siteSettingsResponse.success) {
        this.siteSettings = (siteSettingsResponse.data as SiteSettings | null) ?? null;
      }
    } catch (e) {
      logger.error('Failed to load settings:', e);
    }
  }

  /**
   * 根据配置同步运行时状态
   */
  async syncState(): Promise<void> {
    try {
      await this.loadSettings();

      if (!this.shouldEnableOnCurrentPage()) {
        if (this.isInitialized) {
          this.destroy();
        }
        logger.info('PageNav is disabled for current page');
        return;
      }

      if (!this.isInitialized) {
        this.mount();
        logger.info('PageNav initialized');
        return;
      }

      this.ui.applySettings({
        triggerMode: this.settings.triggerMode,
        panelWidth: this.settings.panelWidth,
        theme: this.settings.theme,
      });
      this.refresh();
    } catch (error) {
      this.handleRuntimeError('syncState', error);
    }
  }

  /**
   * 根据当前页面和配置判断是否启用
   */
  private shouldEnableOnCurrentPage(): boolean {
    if (!this.settings.enabled) {
      return false;
    }

    const domain = window.location.hostname;
    if (
      this.settings.activeListMode === 'blacklist' &&
      this.settings.domainBlacklist.includes(domain)
    ) {
      return false;
    }

    if (
      this.settings.activeListMode === 'whitelist' &&
      !this.settings.domainWhitelist.includes(domain)
    ) {
      return false;
    }

    if (this.siteSettings && this.siteSettings.enabled === false) {
      return false;
    }

    return true;
  }

  /**
   * 挂载 UI 与观察器
   */
  private mount(): void {
    this.ui.init();
    this.ui.applySettings({
      triggerMode: this.settings.triggerMode,
      panelWidth: this.settings.panelWidth,
      theme: this.settings.theme,
    });
    this.ui.show();
    this.ui.createTrigger();
    this.ui.setOutlineClickHandler((anchorId) => {
      if (this.currentMode === 'transcript') {
        this.transcriptTracker.seekToAnchor(anchorId);
        return;
      }

      this.tracker.scrollToAnchor(anchorId, this.settings.smoothScroll);
    });
    this.ui.setDownloadClickHandler(() => {
      void this.downloadCurrentPageAsMarkdown();
    });
    this.ui.setShareButtonClickHandler(() => {
      void this.openShareMenu();
    });
    this.ui.setShareChatGptHandler(() => {
      void this.sendCurrentPageToHostedChat('chatgpt');
    });
    this.ui.setShareClaudeHandler(() => {
      void this.sendCurrentPageToHostedChat('claude');
    });
    this.ui.setShareGeminiHandler(() => {
      void this.sendCurrentPageToHostedChat('gemini');
    });
    this.ui.setShareGrokHandler(() => {
      void this.sendCurrentPageToHostedChat('grok');
    });
    this.ui.setNotebookLmCreateHandler(() => {
      void this.sendCurrentPageToNotebookLm({ mode: 'create' });
    });
    this.ui.setNotebookLmChooseHandler(() => {
      void this.showNotebookLmNotebookList();
    });
    this.ui.setNotebookLmNotebookSelectHandler((notebookId) => {
      void this.sendCurrentPageToNotebookLm({ mode: 'existing', notebookId });
    });
    this.ui.setTranscriptLanguageChangeHandler((language) => {
      this.clearPreparedPageSourceCache();
      this.youtubeTranscript.setPreferredLanguage(language);
    });

    this.isInitialized = true;
    this.bindLifecycleEvents();
    this.observer.init();
    this.startStabilityScan('mount');
  }

  /**
   * 分析页面
   */
  private analyze(): void {
    if (!this.isInitialized) {
      return;
    }

    try {
      if (this.youtubeTranscript.isSupportedPage()) {
        if (this.currentMode === 'outline' && this.youtubeTranscript.getStatus() !== 'ready') {
          this.currentMode = 'transcript';
        }
      }

      const result = this.resolveCurrentAnalysis();
      this.currentItems = result.items;
      this.currentMode = result.mode || 'outline';

      const minimumItemCount = this.currentMode === 'transcript' ? 1 : this.settings.minHeadings;
      if (result.items.length < minimumItemCount) {
        this.currentItems = [];
        this.resetRenderCaches();
        this.transcriptTracker.destroy();
        this.tracker.destroy();
        this.ui.setTranscriptLanguageOptions([], null);

        if (this.youtubeTranscript.isSupportedPage()) {
          this.currentMode = 'transcript';
          this.ui.show();

          const status = this.youtubeTranscript.getStatus();
          const failureReason = this.youtubeTranscript.getFailureReason();
          const message =
            status === 'loading'
              ? getMessage('contentTranscriptLoading', undefined, 'Loading transcript...')
              : buildTranscriptUnavailableMessage(
                  getMessage(
                    'contentTranscriptUnavailable',
                    undefined,
                    'No transcript available for this video.'
                  ),
                  failureReason
                );
          this.ui.renderEmpty(message, this.youtubeTranscript.getPanelTitle());
          return;
        }

        this.currentMode = 'outline';

        if (this.settings.autoHideWhenEmpty) {
          this.ui.hide();
          return;
        }

        this.ui.show();
        this.ui.renderEmpty();
        return;
      }

      this.ui.show();
      if (this.currentMode === 'transcript') {
        const currentLanguage = this.youtubeTranscript.getCurrentLanguage();
        const preferredLanguage = this.youtubeTranscript.getPreferredLanguage();
        const firstLanguage =
          this.youtubeTranscript.getConfiguredPreferredLanguage() || preferredLanguage;
        const availableLanguages = this.youtubeTranscript.getAvailableLanguages();
        const preferredNativeLanguage = availableLanguages.find((availableLanguage) =>
          transcriptLanguagesMatch(availableLanguage, firstLanguage)
        );
        const optionLanguages = [
          preferredNativeLanguage || firstLanguage,
          preferredLanguage,
          currentLanguage,
          ...availableLanguages,
        ].filter((language): language is string => Boolean(language));
        const seenLanguages = new Set<string>();
        const options = optionLanguages
          .filter((language) => {
            const key = normalizeTranscriptLanguageCode(language);
            if (seenLanguages.has(key)) {
              return false;
            }
            seenLanguages.add(key);
            return true;
          })
          .map((language) => {
            const labels = formatTranscriptLanguageLabel(language);
            const hasNativeTrack = availableLanguages.some((availableLanguage) =>
              transcriptLanguagesMatch(availableLanguage, language)
            );
            const isTranslated =
              transcriptLanguagesMatch(firstLanguage, language) &&
              !hasNativeTrack;
            return {
              value: language,
              label: isTranslated
                ? `${labels.label} · ${getMessage('contentTranscriptAutoTranslated', undefined, 'Auto translated')}`
                : labels.label,
              shortLabel: labels.shortLabel,
            };
          });
        this.ui.setTranscriptLanguageOptions(options, currentLanguage);
      } else {
        this.ui.setTranscriptLanguageOptions([], null);
      }
      const outlineSignature = this.buildOutlineRenderSignature(result.items, result.pageTitle);
      if (outlineSignature !== this.lastRenderedOutlineSignature) {
        this.renderOutline(result.items, result.pageTitle);
        this.lastRenderedOutlineSignature = outlineSignature;
      }

      if (this.currentMode === 'transcript') {
        this.lastOutlineTrackerSignature = null;
        this.tracker.destroy();
        const trackerSignature = this.buildTranscriptTrackerSignature(result.items);
        if (trackerSignature !== this.lastTranscriptTrackerSignature) {
          this.transcriptTracker.init(result.items);
          this.lastTranscriptTrackerSignature = trackerSignature;
        } else {
          this.transcriptTracker.updateCurrentPosition();
        }
        return;
      }

      this.lastTranscriptTrackerSignature = null;
      this.transcriptTracker.destroy();
      const trackerSignature = this.buildOutlineTrackerSignature(result);
      if (trackerSignature !== this.lastOutlineTrackerSignature) {
        this.tracker.init(result.items, {
          scrollContainerType: result.scrollContainerType,
          scrollContainerSelector: result.scrollContainerSelector,
        });
        this.lastOutlineTrackerSignature = trackerSignature;
      } else {
        this.tracker.updateCurrentPosition();
      }

      setTimeout(() => {
        this.tracker.updateCurrentPosition();
      }, 100);
    } catch (error) {
      this.handleRuntimeError('analyze', error);
    }
  }

  /**
   * 启动短周期自动补扫，直到结果稳定
   */
  private startStabilityScan(reason: string): void {
    if (!this.isInitialized) {
      return;
    }

    logger.debug(`Starting stability scan: ${reason}`);
    this.stopStabilityScan();

    this.scanCycles = 0;
    this.stableCycles = 0;
    this.lastSnapshot = '';

    this.runStabilityCycle();
    this.scanTimer = window.setInterval(() => {
      this.runStabilityCycle();
    }, STABILITY_CONFIG.SCAN_INTERVAL);
  }

  private runStabilityCycle(): void {
    if (!this.isInitialized) {
      this.stopStabilityScan();
      return;
    }

    this.scanCycles += 1;
    this.analyze();

    const snapshot = this.buildSnapshot();
    if (snapshot === this.lastSnapshot) {
      this.stableCycles += 1;
    } else {
      this.stableCycles = 0;
      this.lastSnapshot = snapshot;
    }

    const isStable = this.stableCycles >= STABILITY_CONFIG.STABLE_CYCLES_REQUIRED;
    const reachedLimit = this.scanCycles >= STABILITY_CONFIG.MAX_SCAN_CYCLES;

    if (isStable || reachedLimit) {
      logger.debug(
        `Stopping stability scan after ${this.scanCycles} cycles, stable=${isStable}, readyState=${document.readyState}`
      );
      this.stopStabilityScan();
    }
  }

  private stopStabilityScan(): void {
    if (this.scanTimer !== null) {
      window.clearInterval(this.scanTimer);
      this.scanTimer = null;
    }
  }

  private buildSnapshot(): string {
    const headings = this.currentItems;
    const container = this.analyzer.getContainer();
    const containerKey = container?.id || container?.className || container?.tagName || 'none';
    const textLength = container?.textContent?.trim().length ?? 0;
    const headingSignature = headings
      .slice(0, 12)
      .map((item) => `${item.level}:${item.text}`)
      .join('|');

    return [
      this.currentMode,
      document.readyState,
      this.youtubeTranscript.getSnapshot(),
      containerKey,
      String(textLength),
      String(headings.length),
      headingSignature,
    ].join('::');
  }

  private buildOutlineRenderSignature(items: OutlineItem[], pageTitle: string): string {
    const languageSignature =
      this.currentMode === 'transcript'
        ? [
            this.youtubeTranscript.getCurrentLanguage() || 'none',
            this.youtubeTranscript.getAvailableLanguages().join('|'),
          ].join('::')
        : 'outline';

    const itemSignature = items
      .map((item) =>
        [
          item.anchorId,
          item.level,
          item.index,
          item.timestampLabel || '',
          item.startTime ?? '',
          item.endTime ?? '',
          item.text,
        ].join(':')
      )
      .join('|');

    return [this.currentMode, pageTitle, languageSignature, itemSignature].join('::');
  }

  private buildTranscriptTrackerSignature(items: OutlineItem[]): string {
    return items
      .filter(
        (item): item is OutlineItem & Required<Pick<OutlineItem, 'startTime' | 'endTime'>> =>
          typeof item.startTime === 'number' && typeof item.endTime === 'number'
      )
      .map((item) => [item.anchorId, item.index, item.startTime, item.endTime].join(':'))
      .join('|');
  }

  private buildOutlineTrackerSignature(
    result: Pick<
      OutlineAnalysisResult,
      'items' | 'scrollContainerType' | 'scrollContainerSelector'
    >
  ): string {
    const itemSignature = result.items
      .map((item) => [item.anchorId, item.level, item.index, item.text].join(':'))
      .join('|');

    return [
      result.scrollContainerType || 'window',
      result.scrollContainerSelector || 'none',
      itemSignature,
    ].join('::');
  }

  private resetRenderCaches(): void {
    this.lastRenderedOutlineSignature = null;
    this.lastOutlineTrackerSignature = null;
    this.lastTranscriptTrackerSignature = null;
  }

  private bindLifecycleEvents(): void {
    if (!this.loadHandler) {
      this.loadHandler = () => {
        window.setTimeout(() => {
          this.startStabilityScan('window-load');
        }, STABILITY_CONFIG.LOAD_RESCAN_DELAY);
      };
      window.addEventListener('load', this.loadHandler, { once: false });
    }

    if (!this.visibilityHandler) {
      this.visibilityHandler = () => {
        if (document.visibilityState === 'visible') {
          this.startStabilityScan('visibility');
        }
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }
  }

  private unbindLifecycleEvents(): void {
    if (this.loadHandler) {
      window.removeEventListener('load', this.loadHandler);
      this.loadHandler = null;
    }

    if (this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
  }

  /**
   * 渲染目录
   */
  private renderOutline(items: OutlineItem[], pageTitle: string): void {
    this.ui.updateTriggerPreview(items);
    const html = items
      .map(
        (item) => {
          const classes = ['pn-outline-item', `level-${item.level}`];
          let content = escapeHtml(item.text);

          if (item.timestampLabel) {
            classes.push('transcript');
            content = `
              <span class="pn-outline-item-time">${escapeHtml(item.timestampLabel)}</span>
              <span class="pn-outline-item-text">${escapeHtml(item.text)}</span>
            `;
          }

          return `<li class="${classes.join(' ')}" data-anchor="${escapeHtml(item.anchorId)}" title="${escapeHtml(item.text)}">${content}</li>`;
        }
      )
      .join('');

    this.ui.renderPanel(pageTitle, html);
  }

  /**
   * 刷新目录
   */
  refresh(): void {
    if (!this.isInitialized) {
      return;
    }

    try {
      this.clearPreparedPageSourceCache();
      logger.debug('Refreshing outline...');
      this.startStabilityScan('manual');
    } catch (error) {
      this.handleRuntimeError('refresh', error);
    }
  }

  /**
   * 当前目录标题数量
   */
  getHeadingCount(): number {
    return this.currentItems.length;
  }

  /**
   * 切换当前页面目录面板的显示状态
   */
  toggleOutlinePanel(options: { showFeedback?: boolean } = {}): boolean {
    if (!this.isInitialized) {
      if (options.showFeedback) {
        this.ui.showToast(
          getMessage('contentShortcutDisabled', undefined, 'PageNav is disabled on this page.')
        );
      }
      return false;
    }

    const minimumItemCount = this.currentMode === 'transcript' ? 1 : this.settings.minHeadings;
    if (this.currentItems.length < minimumItemCount) {
      if (options.showFeedback) {
        this.ui.showToast(
          getMessage(
            'contentShortcutNoOutline',
            undefined,
            'No outline available on this page.'
          )
        );
      }
      return false;
    }

    this.ui.show();
    this.ui.toggle();
    return true;
  }

  private async downloadCurrentPageAsMarkdown(): Promise<boolean> {
    if (this.isDownloading) {
      return false;
    }

    const result = await this.preparePageSource();
    if (!result?.markdown) {
      this.ui.showToast(
        getMessage(
          'contentDownloadUnavailable',
          undefined,
          'No readable content found on this page.'
        )
      );
      return false;
    }

    this.isDownloading = true;

    try {
      const response = await safeRuntimeSendMessage<{ success?: boolean; error?: string }>({
        type: 'DOWNLOAD_MARKDOWN',
        payload: {
          markdown: result.markdown,
          fileName: result.fileName,
        },
      });

      if (!response?.success) {
        throw new Error(response?.error || 'Download failed');
      }

      this.ui.showToast(
        getMessage(
          'contentDownloadSuccess',
          undefined,
          'Markdown downloaded.'
        )
      );
      return true;
    } catch (error) {
      logger.error('Failed to download markdown:', error);
      this.ui.showToast(
        getMessage(
          'contentDownloadFailed',
          undefined,
          'Failed to download Markdown.'
        )
      );
      return false;
    } finally {
      this.isDownloading = false;
    }
  }

  private async openShareMenu(): Promise<void> {
    this.ui.setShareMenuState({
      error: this.notebookLmListError,
      loading: this.isNotebookLmListLoading,
      notebooks: this.notebookLmNotebooks,
      open: true,
      sending: this.isSendingToShareTarget,
      view: 'root',
    });

    void this.preparePageSource();
    void this.ensureNotebookLmNotebooksLoaded();
  }

  private async showNotebookLmNotebookList(): Promise<void> {
    this.ui.setShareMenuState({
      error: this.notebookLmListError,
      loading: this.isNotebookLmListLoading,
      notebooks: this.notebookLmNotebooks,
      open: true,
      sending: this.isSendingToShareTarget,
      view: 'choose',
    });

    void this.ensureNotebookLmNotebooksLoaded();
  }

  private async ensureNotebookLmNotebooksLoaded(force = false): Promise<void> {
    if (this.isNotebookLmListLoading) {
      return;
    }

    if (!force && this.hasLoadedNotebookLmList) {
      this.ui.setShareMenuState({
        error: this.notebookLmListError,
        loading: false,
        notebooks: this.notebookLmNotebooks,
      });
      return;
    }

    this.isNotebookLmListLoading = true;
    this.notebookLmListError = null;
    this.ui.setShareMenuState({
      error: null,
      loading: true,
      notebooks: this.notebookLmNotebooks,
    });

    try {
      const response = await safeRuntimeSendMessage<{
        success?: boolean;
        error?: string;
        data?: { notebooks?: NotebookLmNotebookSummary[] };
      }>({
        type: 'GET_NOTEBOOKLM_NOTEBOOKS',
      });

      if (!response?.success) {
        throw new Error(response?.error || 'Failed to load NotebookLM notebooks.');
      }

      this.notebookLmNotebooks = response.data?.notebooks || [];
      this.hasLoadedNotebookLmList = true;
      this.notebookLmListError = null;
      this.ui.setShareMenuState({
        error: null,
        loading: false,
        notebooks: this.notebookLmNotebooks,
      });
    } catch (error) {
      logger.error('Failed to load NotebookLM notebooks:', error);
      this.notebookLmListError =
        error instanceof Error ? error.message : 'Failed to load NotebookLM notebooks.';
      this.ui.setShareMenuState({
        error: this.notebookLmListError,
        loading: false,
        notebooks: [],
      });
    } finally {
      this.isNotebookLmListLoading = false;
    }
  }

  private async sendCurrentPageToNotebookLm(target: NotebookLmTarget): Promise<void> {
    if (this.isSendingToShareTarget) {
      return;
    }

    this.isSendingToShareTarget = true;
    this.notebookLmListError = null;
    this.ui.setShareMenuState({
      error: null,
      sending: true,
    });
    this.ui.closeShareMenu();
    this.ui.showToast(
      getMessage(
        'contentNotebookLmSending',
        undefined,
        'Sending to NotebookLM...'
      )
    );

    try {
      const source = await this.preparePageSource();
      if (!source) {
        throw new Error(
          getMessage(
            'contentDownloadUnavailable',
            undefined,
            'No readable content found on this page.'
          )
        );
      }

      let resolvedTarget = target;
      if (target.mode === 'create') {
        resolvedTarget = {
          mode: 'create',
          notebookTitle: source.title,
        };
      }

      const response = await safeRuntimeSendMessage<{ success?: boolean; error?: string }>({
        type: 'SEND_TO_NOTEBOOKLM',
        payload: {
          target: resolvedTarget,
          source,
        },
      });

      if (!response?.success) {
        throw new Error(response?.error || 'Failed to send this page to NotebookLM.');
      }

      this.ui.showToast(
        getMessage(
          'contentNotebookLmSuccess',
          undefined,
          'Added to NotebookLM.'
        )
      );
    } catch (error) {
      logger.error('Failed to send page to NotebookLM:', error);
      const message =
        error instanceof Error ? error.message : 'Failed to send this page to NotebookLM.';
      this.notebookLmListError = message;
      this.ui.setShareMenuState({
        error: message,
      });
      this.ui.showToast(message);
    } finally {
      this.isSendingToShareTarget = false;
      this.ui.setShareMenuState({
        sending: false,
      });
    }
  }

  private async sendCurrentPageToHostedChat(target: HostedChatTarget): Promise<void> {
    if (this.isSendingToShareTarget) {
      return;
    }

    this.isSendingToShareTarget = true;
    this.ui.setShareMenuState({
      sending: true,
    });
    this.ui.closeShareMenu();

    const sendingMessage =
      target === 'chatgpt'
        ? getMessage('contentChatGptSending', undefined, 'Sending to ChatGPT...')
        : target === 'claude'
          ? getMessage('contentClaudeSending', undefined, 'Sending to Claude...')
          : target === 'gemini'
            ? getMessage('contentGeminiSending', undefined, 'Sending to Gemini...')
            : getMessage('contentGrokSending', undefined, 'Sending to Grok...');
    const successMessage =
      target === 'chatgpt'
        ? getMessage('contentChatGptSuccess', undefined, 'Attached in ChatGPT.')
        : target === 'claude'
          ? getMessage('contentClaudeSuccess', undefined, 'Attached in Claude.')
          : target === 'gemini'
            ? getMessage('contentGeminiSuccess', undefined, 'Attached in Gemini.')
            : getMessage('contentGrokSuccess', undefined, 'Attached in Grok.');

    this.ui.showToast(sendingMessage);

    try {
      const source = await this.preparePageSource();
      if (!source) {
        throw new Error(
          getMessage(
            'contentDownloadUnavailable',
            undefined,
            'No readable content found on this page.'
          )
        );
      }

      const response = await safeRuntimeSendMessage<{ success?: boolean; error?: string }>({
        type: 'SEND_TO_HOSTED_CHAT',
        payload: {
          target,
          source,
        },
      });

      if (!response?.success) {
        throw new Error(
          response?.error ||
            (target === 'chatgpt'
              ? 'Failed to send this page to ChatGPT.'
              : target === 'claude'
                ? 'Failed to send this page to Claude.'
                : target === 'gemini'
                  ? 'Failed to send this page to Gemini.'
                  : 'Failed to send this page to Grok.')
        );
      }

      this.ui.showToast(successMessage);
    } catch (error) {
      const label =
        target === 'chatgpt'
          ? 'ChatGPT'
          : target === 'claude'
            ? 'Claude'
            : target === 'gemini'
              ? 'Gemini'
              : 'Grok';
      logger.error(`Failed to send page to ${label}:`, error);
      const message =
        error instanceof Error ? error.message : `Failed to send this page to ${label}.`;
      this.ui.showToast(message);
    } finally {
      this.isSendingToShareTarget = false;
      this.ui.setShareMenuState({
        sending: false,
      });
    }
  }

  private async preparePageSource(): Promise<PreparedPageSource | null> {
    const currentUrl = window.location.href;
    if (this.preparedPageSourcePromise && this.preparedPageSourceUrl === currentUrl) {
      return this.preparedPageSourcePromise;
    }

    this.preparedPageSourceUrl = currentUrl;
    this.preparedPageSourcePromise = this.buildPreparedPageSource(currentUrl).catch((error) => {
      logger.error('Failed to prepare page source:', error);
      return null;
    });

    return this.preparedPageSourcePromise;
  }

  private async buildPreparedPageSource(url: string): Promise<PreparedPageSource | null> {
    if (this.currentMode === 'transcript') {
      const transcriptItems = this.currentItems.filter(
        (item) => item.timestampLabel || typeof item.startTime === 'number'
      );
      if (transcriptItems.length === 0) {
        return null;
      }

      const title = this.youtubeTranscript.getPanelTitle();
      const createdAt = Date.now();
      const fileName = `${buildDocumentBaseName(slugify(title), new Date(createdAt))}.md`;
      const markdown = buildTranscriptMarkdown(title, transcriptItems);
      const textContent = transcriptItems.map((item) => item.text.trim()).filter(Boolean).join('\n');

      return {
        createdAt,
        fileName,
        markdown,
        sourceType: 'transcript',
        sourceUrl: url,
        textContent,
        title,
      };
    }

    const article = await fetchArticleFromCurrentPage(url);
    const fetchedAt = article.fetchedAt;
    const baseName = buildDocumentBaseName(slugify(article.title), new Date(fetchedAt));

    return {
      createdAt: fetchedAt,
      fileName: `${baseName}.md`,
      markdown: articleToMarkdown(article),
      sourceType: 'article',
      sourceUrl: url,
      textContent: article.textContent,
      title: article.title,
    };
  }

  private clearPreparedPageSourceCache(): void {
    this.preparedPageSourcePromise = null;
    this.preparedPageSourceUrl = null;
  }

  /**
   * 销毁
   */
  destroy(): void {
    this.stopStabilityScan();
    this.unbindLifecycleEvents();
    this.observer.destroy();
    this.tracker.destroy();
    this.transcriptTracker.destroy();
    this.youtubeTranscript.destroy();
    this.ui.destroy();
    this.currentItems = [];
    this.currentMode = 'outline';
    this.clearPreparedPageSourceCache();
    this.resetRenderCaches();
    this.isInitialized = false;
  }

  private resolveCurrentAnalysis(): OutlineAnalysisResult {
    if (this.youtubeTranscript.isSupportedPage()) {
      const transcriptResult = this.youtubeTranscript.getResult();
      if (transcriptResult) {
        return transcriptResult;
      }

      return {
        pageTitle: this.youtubeTranscript.getPanelTitle(),
        scrollContainerType: 'window',
        items: [],
        mode: 'transcript',
        source: 'heuristic',
        adaptedBy: 'youtube-transcript',
      };
    } else {
      this.youtubeTranscript.destroy();
    }

    const outlineResult = this.analyzer.analyze();
    return {
      ...outlineResult,
      mode: 'outline',
    };
  }

  private handleRuntimeError(phase: string, error: unknown): void {
    if (isExtensionContextError(error)) {
      logger.warn(`PageNav runtime error during ${phase}: extension context invalidated`);
    } else {
      logger.error(`PageNav runtime error during ${phase}:`, error);
    }
    this.stopStabilityScan();
    this.transcriptTracker.destroy();
    this.tracker.destroy();
    this.currentItems = [];
    this.currentMode = 'outline';
    this.resetRenderCaches();

    if (this.isInitialized) {
      this.ui.hide();
    }
  }
}

// 导出单例
export const pageNav = new PageNavRuntime();

function buildTranscriptUnavailableMessage(baseMessage: string, failureReason: string): string {
  const normalizedFailureReason = failureReason.replace(/^Error:\s*/i, '').trim();

  if (
    !normalizedFailureReason ||
    normalizedFailureReason === 'idle' ||
    normalizedFailureReason === 'none'
  ) {
    return baseMessage;
  }

  if (normalizedFailureReason === 'transcript-service-not-configured') {
    return `${baseMessage} ${getMessage(
      'contentTranscriptServiceNotConfigured',
      undefined,
      'Configure the transcript service URL at build time to enable YouTube transcripts.'
    )}`;
  }

  if (normalizedFailureReason === 'youtube-trial-ended') {
    const upgradeUrl = `${PAGE_URLS.HOME}#price`;
    return `${baseMessage} Upgrade to Pro to keep using YouTube transcript navigation. <a href="${upgradeUrl}" target="_blank" rel="noopener noreferrer">Upgrade to Pro</a>`;
  }

  if (normalizedFailureReason === 'youtube-pro-required') {
    return `${baseMessage} ${getMessage(
      'contentTranscriptProRequired',
      undefined,
      'This account does not have YouTube access yet. Upgrade to Pro to unlock transcripts.'
    )}`;
  }

  if (normalizedFailureReason === 'preferred-language-unavailable') {
    return `${baseMessage} ${getMessage(
      'contentTranscriptPreferredLanguageUnavailable',
      undefined,
      'Auto-translated transcript is not available for your selected language on this video.'
    )}`;
  }

  const benignReasons = new Set([
    'no-caption-track',
    'empty-cues',
    'Transcript provider request timed out',
    'Transcript request timed out',
    'No transcript available for this video.',
    'Transcript service returned no cues',
  ]);

  if (benignReasons.has(normalizedFailureReason)) {
    return baseMessage;
  }

  return `${baseMessage} [${normalizedFailureReason}]`;
}
