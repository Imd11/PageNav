import type { PageNavSettings, OutlineItem, SiteSettings } from '../../shared/types';
import { OBSERVER_CONFIG, STABILITY_CONFIG } from '../../shared/constants';
import { escapeHtml } from '../../shared/dom';
import { debounce } from '../../shared/dom';
import { getMessage } from '../../shared/i18n';
import { logger } from '../../shared/log';
import { UIShell } from '../ui/shell';
import { OutlineAnalyzer } from '../outline/analyzer';
import { ScrollTracker } from '../scroll/tracker';
import { articleToMarkdown, fetchArticleFromCurrentPage } from '../export/article-extractor';
import { buildDocumentBaseName, slugify } from '../export/files';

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
  private observer: PageObserver;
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

  constructor() {
    this.ui = new UIShell();
    this.analyzer = new OutlineAnalyzer();
    this.tracker = new ScrollTracker((item) => {
      if (item) {
        this.ui.setActiveItem(item.anchorId);
      }
    });
    this.observer = new PageObserver(() => {
      this.startStabilityScan('mutation');
    });
    this.settings = {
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
        chrome.runtime.sendMessage({ type: 'GET_SETTINGS' }),
        chrome.runtime.sendMessage({
          type: 'GET_SITE_SETTINGS',
          payload: { domain: window.location.hostname },
        }),
      ]);

      if (settingsResponse.success && settingsResponse.data) {
        this.settings = { ...this.settings, ...settingsResponse.data };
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
      this.tracker.scrollToAnchor(anchorId, this.settings.smoothScroll);
    });
    this.ui.setDownloadClickHandler(() => {
      void this.downloadCurrentPageAsMarkdown();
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

    const result = this.analyzer.analyze();
    // 检查是否满足最小标题数量
    if (result.items.length < this.settings.minHeadings) {
      if (this.settings.autoHideWhenEmpty) {
        this.ui.hide();
        this.tracker.destroy();
        return;
      }

      this.ui.show();
      this.ui.renderEmpty();
      this.tracker.destroy();
      return;
    }

    this.ui.show();

    // 渲染目录
    this.renderOutline(result.items, result.pageTitle);

    // 初始化滚动跟踪
    this.tracker.init(result.items, {
      scrollContainerType: result.scrollContainerType,
      scrollContainerSelector: result.scrollContainerSelector,
    });

    // 更新当前位置
    setTimeout(() => {
      this.tracker.updateCurrentPosition();
    }, 100);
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
    const headings = this.analyzer.getHeadings();
    const container = this.analyzer.getContainer();
    const containerKey = container?.id || container?.className || container?.tagName || 'none';
    const textLength = container?.textContent?.trim().length ?? 0;
    const headingSignature = headings
      .slice(0, 12)
      .map((item) => `${item.level}:${item.text}`)
      .join('|');

    return [
      document.readyState,
      containerKey,
      String(textLength),
      String(headings.length),
      headingSignature,
    ].join('::');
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
        (item) =>
          `<li class="pn-outline-item level-${item.level}" data-anchor="${escapeHtml(item.anchorId)}" title="${escapeHtml(item.text)}">${escapeHtml(item.text)}</li>`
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

    logger.debug('Refreshing outline...');
    this.startStabilityScan('manual');
  }

  /**
   * 当前目录标题数量
   */
  getHeadingCount(): number {
    return this.analyzer.getHeadings().length;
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

    if (this.analyzer.getHeadings().length < this.settings.minHeadings) {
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

    const container = this.analyzer.getContainer();
    void container;

    let result: { markdown: string; fileName: string } | null = null;
    try {
      const article = await fetchArticleFromCurrentPage(window.location.href);
      const baseName = buildDocumentBaseName(slugify(article.title), new Date(article.fetchedAt));
      result = {
        markdown: articleToMarkdown(article),
        fileName: `${baseName}.md`,
      };
    } catch (error) {
      logger.error('Failed to extract article for markdown download:', error);
    }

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
      const response = await chrome.runtime.sendMessage({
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

  /**
   * 销毁
   */
  destroy(): void {
    this.stopStabilityScan();
    this.unbindLifecycleEvents();
    this.observer.destroy();
    this.tracker.destroy();
    this.ui.destroy();
    this.isInitialized = false;
  }
}

// 导出单例
export const pageNav = new PageNavRuntime();
