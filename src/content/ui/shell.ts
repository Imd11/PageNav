import type {
  NotebookLmNotebookSummary,
  OutlineItem,
  PageNavSettings,
  PageNavTheme,
} from '../../shared/types';
import { PREFIX, TRIGGER_CONFIG } from '../../shared/constants';
import { getMessage } from '../../shared/i18n';

type TranscriptLanguageOption = {
  value: string;
  label: string;
  shortLabel: string;
};

type ShareMenuView = 'root' | 'notebooklm' | 'choose';

/**
 * UI Shell - Shadow DOM 容器管理
 * 创建和管理 PageNav 的 Shadow DOM 宿主容器
 */
export class UIShell {
  private container: HTMLDivElement | null = null;
  private shadowRoot: ShadowRoot | null = null;
  private isExpanded = false;
  private isPinned = false;
  private activeAnchorId: string | null = null;
  private activeRevealTimers: number[] = [];
  private toastTimer: number | null = null;
  private onToggle?: (expanded: boolean) => void;
  private outlineClickHandler?: (anchorId: string) => void;
  private downloadClickHandler?: () => void;
  private shareButtonClickHandler?: () => void;
  private shareChatGptHandler?: () => void;
  private shareClaudeHandler?: () => void;
  private shareGeminiHandler?: () => void;
  private shareGrokHandler?: () => void;
  private notebookLmCreateHandler?: () => void;
  private notebookLmChooseHandler?: () => void;
  private notebookLmNotebookSelectHandler?: (notebookId: string) => void;
  private transcriptLanguageChangeHandler?: (language: string) => void;
  private triggerMode: PageNavSettings['triggerMode'] = 'hover';
  private theme: PageNavTheme = 'paper';
  private collapseTimer: number | null = null;
  private transcriptLanguageOptions: TranscriptLanguageOption[] = [];
  private currentTranscriptLanguage: string | null = null;
  private isTranscriptLanguageMenuOpen = false;
  private isShareMenuOpen = false;
  private shareMenuView: ShareMenuView = 'root';
  private notebookLmNotebooks: NotebookLmNotebookSummary[] = [];
  private notebookLmSearchQuery = '';
  private notebookLmError: string | null = null;
  private isNotebookLmLoading = false;
  private isShareSending = false;
  private isPointerInsidePanelContent = false;
  private pendingActiveRevealMode: 'nearest' | 'center' | null = null;

  constructor(onToggle?: (expanded: boolean) => void) {
    this.onToggle = onToggle;
  }

  /**
   * 初始化容器
   */
  init(): void {
    if (this.container) return;

    // 创建宿主容器
    this.container = document.createElement('div');
    this.container.id = `${PREFIX}-container`;
    this.container.className = `${PREFIX}-container`;
    this.container.setAttribute('aria-hidden', 'true');

    // 创建 Shadow DOM
    this.shadowRoot = this.container.attachShadow({ mode: 'open' });

    // 添加到页面
    document.body.appendChild(this.container);

    this.initStyles();
  }

  /**
   * 初始化样式
   */
  private initStyles(): void {
    if (!this.shadowRoot) return;

    const style = document.createElement('style');
    style.textContent = this.getStyles();
    this.shadowRoot.appendChild(style);
  }

  /**
   * 获取样式字符串
   */
  private getStyles(): string {
    return `
      :host {
        all: initial;
        position: fixed;
        top: 0;
        right: 0;
        width: 0;
        height: 100vh;
        z-index: 2147483647;
        pointer-events: none;
        --${PREFIX}-panel-width: ${TRIGGER_CONFIG.PANEL_WIDTH}px;
        --${PREFIX}-text: #28231d;
        --${PREFIX}-muted: rgba(77, 69, 61, 0.72);
        --${PREFIX}-muted-soft: rgba(77, 69, 61, 0.24);
        --${PREFIX}-panel-bg: rgba(248, 245, 239, 0.98);
        --${PREFIX}-panel-border: rgba(66, 59, 52, 0.08);
        --${PREFIX}-panel-shadow: 0 22px 48px rgba(26, 21, 18, 0.14);
        --${PREFIX}-line: rgba(66, 59, 52, 0.28);
        --${PREFIX}-line-hover: rgba(42, 36, 31, 0.56);
        --${PREFIX}-hover-bg: rgba(66, 59, 52, 0.08);
        --${PREFIX}-active-bg: rgba(66, 59, 52, 0.12);
        --${PREFIX}-title: #26211b;
        --${PREFIX}-scrollbar: rgba(77, 69, 61, 0.22);
        --${PREFIX}-scrollbar-hover: rgba(77, 69, 61, 0.34);
        font-family: "SF Pro Text", "Segoe UI", "Helvetica Neue", Arial, sans-serif;
        font-size: 14px;
        line-height: 1.45;
        color: var(--${PREFIX}-text);
      }

      :host([data-theme='linen']) {
        --${PREFIX}-text: #2d261f;
        --${PREFIX}-muted: rgba(85, 72, 58, 0.72);
        --${PREFIX}-muted-soft: rgba(111, 93, 75, 0.22);
        --${PREFIX}-panel-bg: rgba(244, 236, 226, 0.98);
        --${PREFIX}-panel-border: rgba(122, 99, 78, 0.11);
        --${PREFIX}-panel-shadow: 0 22px 52px rgba(62, 45, 31, 0.15);
        --${PREFIX}-line: rgba(104, 84, 63, 0.32);
        --${PREFIX}-line-hover: rgba(77, 58, 39, 0.58);
        --${PREFIX}-hover-bg: rgba(118, 90, 63, 0.1);
        --${PREFIX}-active-bg: rgba(118, 90, 63, 0.15);
        --${PREFIX}-title: #241d17;
        --${PREFIX}-scrollbar: rgba(109, 84, 61, 0.24);
        --${PREFIX}-scrollbar-hover: rgba(109, 84, 61, 0.36);
      }

      :host([data-theme='graphite']) {
        --${PREFIX}-text: #f0ece6;
        --${PREFIX}-muted: rgba(226, 219, 210, 0.72);
        --${PREFIX}-muted-soft: rgba(240, 231, 222, 0.16);
        --${PREFIX}-panel-bg: rgba(31, 32, 35, 0.96);
        --${PREFIX}-panel-border: rgba(255, 255, 255, 0.08);
        --${PREFIX}-panel-shadow: 0 24px 54px rgba(0, 0, 0, 0.34);
        --${PREFIX}-line: rgba(231, 224, 214, 0.34);
        --${PREFIX}-line-hover: rgba(248, 241, 233, 0.76);
        --${PREFIX}-hover-bg: rgba(255, 255, 255, 0.08);
        --${PREFIX}-active-bg: rgba(255, 255, 255, 0.13);
        --${PREFIX}-title: #fbf8f4;
        --${PREFIX}-scrollbar: rgba(255, 255, 255, 0.18);
        --${PREFIX}-scrollbar-hover: rgba(255, 255, 255, 0.28);
      }

      :host([data-theme='midnight']) {
        --${PREFIX}-text: #e8edf4;
        --${PREFIX}-muted: rgba(214, 222, 232, 0.72);
        --${PREFIX}-muted-soft: rgba(214, 222, 232, 0.14);
        --${PREFIX}-panel-bg: rgba(15, 21, 28, 0.96);
        --${PREFIX}-panel-border: rgba(183, 199, 218, 0.11);
        --${PREFIX}-panel-shadow: 0 26px 60px rgba(0, 0, 0, 0.42);
        --${PREFIX}-line: rgba(203, 215, 229, 0.36);
        --${PREFIX}-line-hover: rgba(239, 246, 255, 0.78);
        --${PREFIX}-hover-bg: rgba(210, 224, 240, 0.08);
        --${PREFIX}-active-bg: rgba(210, 224, 240, 0.14);
        --${PREFIX}-title: #f7fbff;
        --${PREFIX}-scrollbar: rgba(214, 222, 232, 0.18);
        --${PREFIX}-scrollbar-hover: rgba(214, 222, 232, 0.28);
      }

      :host(.hidden) {
        display: none;
      }

      :host(.toast-only) .${PREFIX}-trigger,
      :host(.toast-only) .${PREFIX}-panel {
        display: none;
      }

      .${PREFIX}-trigger {
        position: absolute;
        right: 14px;
        top: clamp(108px, 29vh, 260px);
        width: 40px;
        min-height: 84px;
        cursor: pointer;
        pointer-events: auto;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        justify-content: flex-start;
        gap: 10px;
        padding: 6px 0;
        transition: opacity 180ms ease, transform 220ms ease;
        opacity: 0.7;
      }

      .${PREFIX}-trigger:hover {
        opacity: 1;
        transform: translateX(-2px);
      }

      :host(.pinned) .${PREFIX}-trigger {
        opacity: 0;
        transform: translateX(8px);
        pointer-events: none;
      }

      .${PREFIX}-trigger-line {
        width: var(--line-width, 24px);
        height: 4px;
        background: var(--${PREFIX}-line);
        border-radius: 999px;
        transition: width 180ms ease, background 180ms ease, opacity 180ms ease;
      }

      .${PREFIX}-trigger:hover .${PREFIX}-trigger-line {
        background: var(--${PREFIX}-line-hover);
      }

      .${PREFIX}-panel {
        position: absolute;
        right: 12px;
        top: clamp(88px, 17vh, 180px);
        width: min(var(--${PREFIX}-panel-width), 370px);
        max-height: min(66vh, calc(100vh - 112px));
        background: var(--${PREFIX}-panel-bg);
        border: 1px solid var(--${PREFIX}-panel-border);
        border-radius: 18px;
        box-shadow: var(--${PREFIX}-panel-shadow);
        overflow: hidden;
        transition: opacity 180ms ease, transform 240ms ease;
        pointer-events: none;
        display: flex;
        flex-direction: column;
        opacity: 0;
        transform: translateX(12px) scale(0.985);
        backdrop-filter: blur(14px);
      }

      .${PREFIX}-panel.expanded {
        opacity: 1;
        transform: translateX(0) scale(1);
        pointer-events: auto;
      }

      .${PREFIX}-panel-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        padding: 14px 14px 10px 16px;
        border-bottom: 1px solid var(--${PREFIX}-panel-border);
        flex-shrink: 0;
      }

      .${PREFIX}-panel-title {
        flex: 1 1 auto;
        min-width: 0;
        font-size: 15px;
        font-weight: 600;
        color: var(--${PREFIX}-title);
        margin: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .${PREFIX}-panel-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex: 0 0 auto;
        margin-left: auto;
      }

      .${PREFIX}-panel-action {
        width: 30px;
        height: 30px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 auto;
        border-radius: 10px;
        border: 1px solid var(--${PREFIX}-panel-border);
        background: rgba(255, 255, 255, 0.28);
        color: var(--${PREFIX}-muted);
        cursor: pointer;
        transition: background 150ms ease, color 150ms ease, transform 150ms ease, border-color 150ms ease;
      }

      .${PREFIX}-panel-action:hover {
        background: var(--${PREFIX}-hover-bg);
        color: var(--${PREFIX}-title);
        border-color: var(--${PREFIX}-muted-soft);
        transform: translateY(-1px);
      }

      .${PREFIX}-panel-action.active {
        background: var(--${PREFIX}-hover-bg);
        color: var(--${PREFIX}-title);
        border-color: var(--${PREFIX}-muted-soft);
      }

      .${PREFIX}-panel-action:active {
        transform: translateY(0);
      }

      .${PREFIX}-panel-action svg {
        width: 16px;
        height: 16px;
        stroke: currentColor;
        stroke-width: 1.8;
        fill: none;
        stroke-linecap: round;
        stroke-linejoin: round;
      }

      .${PREFIX}-language-control {
        position: relative;
        display: inline-flex;
      }

      .${PREFIX}-notebooklm-control {
        position: relative;
        display: inline-flex;
        z-index: 3;
      }

      .${PREFIX}-panel-language {
        width: auto;
        min-width: 42px;
        padding: 0 10px;
        gap: 4px;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.02em;
      }

      .${PREFIX}-panel-notebooklm svg {
        width: 16px;
        height: 16px;
        flex: 0 0 auto;
        stroke: none;
        fill: currentColor;
      }

      .${PREFIX}-language-menu.hidden {
        display: none;
      }

      .${PREFIX}-panel-language-label {
        max-width: 56px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .${PREFIX}-panel-language-caret {
        width: 10px;
        height: 10px;
        flex: 0 0 auto;
      }

      .${PREFIX}-language-menu {
        position: absolute;
        top: calc(100% + 8px);
        right: 0;
        min-width: 132px;
        padding: 6px;
        display: flex;
        flex-direction: column;
        gap: 4px;
        border-radius: 12px;
        border: 1px solid var(--${PREFIX}-panel-border);
        background: var(--${PREFIX}-panel-bg);
        box-shadow: var(--${PREFIX}-panel-shadow);
        backdrop-filter: blur(14px);
      }

      .${PREFIX}-notebooklm-menu.hidden {
        display: none;
      }

      .${PREFIX}-notebooklm-menu {
        position: absolute;
        top: calc(100% + 8px);
        right: 0;
        z-index: 4;
        width: min(170px, calc(100vw - 48px));
        max-height: min(360px, calc(100vh - 140px));
        padding: 8px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        border-radius: 14px;
        border: 1px solid var(--${PREFIX}-panel-border);
        background: color-mix(in srgb, var(--${PREFIX}-panel-bg) 100%, #f7f3ec 0%);
        box-shadow: var(--${PREFIX}-panel-shadow);
        backdrop-filter: none;
        overflow-x: hidden;
        overflow-y: auto;
        overscroll-behavior: contain;
      }

      .${PREFIX}-notebooklm-pane {
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-height: 0;
      }

      .${PREFIX}-notebooklm-row {
        display: flex;
        align-items: center;
        gap: 8px;
      }

      .${PREFIX}-notebooklm-back {
        width: 30px;
        height: 30px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 auto;
        border: 0;
        border-radius: 10px;
        background: transparent;
        color: var(--${PREFIX}-muted);
        cursor: pointer;
        transition: background 150ms ease, color 150ms ease;
      }

      .${PREFIX}-notebooklm-back:hover {
        background: var(--${PREFIX}-hover-bg);
        color: var(--${PREFIX}-title);
      }

      .${PREFIX}-notebooklm-back svg {
        width: 16px;
        height: 16px;
        stroke: currentColor;
        stroke-width: 1.8;
        fill: none;
        stroke-linecap: round;
        stroke-linejoin: round;
      }

      .${PREFIX}-notebooklm-search {
        width: 100%;
        height: 34px;
        padding: 0 12px;
        border-radius: 10px;
        border: 1px solid var(--${PREFIX}-panel-border);
        background: rgba(255, 255, 255, 0.22);
        color: var(--${PREFIX}-text);
        font: inherit;
        outline: none;
      }

      .${PREFIX}-notebooklm-search::placeholder {
        color: var(--${PREFIX}-muted);
      }

      .${PREFIX}-notebooklm-search:focus {
        border-color: var(--${PREFIX}-muted-soft);
        box-shadow: 0 0 0 3px rgba(92, 116, 142, 0.12);
      }

      .${PREFIX}-notebooklm-actions,
      .${PREFIX}-notebooklm-results {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .${PREFIX}-notebooklm-results {
        max-height: 248px;
        overflow-y: auto;
        padding-right: 2px;
      }

      .${PREFIX}-notebooklm-action,
      .${PREFIX}-notebooklm-item {
        width: 100%;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 12px;
        border: 0;
        border-radius: 12px;
        background: transparent;
        color: var(--${PREFIX}-text);
        font: inherit;
        text-align: left;
        cursor: pointer;
        transition: background 150ms ease, color 150ms ease;
      }

      .${PREFIX}-notebooklm-action:hover,
      .${PREFIX}-notebooklm-item:hover {
        background: rgba(66, 59, 52, 0.14);
        color: var(--${PREFIX}-title);
      }

      .${PREFIX}-notebooklm-action[disabled],
      .${PREFIX}-notebooklm-item[disabled] {
        opacity: 0.56;
        cursor: default;
      }

      .${PREFIX}-notebooklm-item-icon {
        width: 18px;
        flex: 0 0 auto;
        text-align: center;
        color: currentColor;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }

      .${PREFIX}-notebooklm-item-icon svg {
        width: 18px;
        height: 18px;
        display: block;
      }

      .${PREFIX}-notebooklm-item-icon svg path,
      .${PREFIX}-notebooklm-item-icon svg circle,
      .${PREFIX}-notebooklm-item-icon svg polygon {
        fill: currentColor;
      }

      .${PREFIX}-notebooklm-item-icon svg[data-stroke='true'] path,
      .${PREFIX}-notebooklm-item-icon svg[data-stroke='true'] circle,
      .${PREFIX}-notebooklm-item-icon svg[data-stroke='true'] polygon {
        fill: none;
        stroke: currentColor;
        stroke-width: 1.8;
        stroke-linecap: round;
        stroke-linejoin: round;
      }

      .${PREFIX}-notebooklm-item-copy {
        min-width: 0;
        flex: 1 1 auto;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }

      .${PREFIX}-notebooklm-item-title {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 12px;
        font-weight: 600;
      }

      .${PREFIX}-notebooklm-action-create .${PREFIX}-notebooklm-item-title,
      .${PREFIX}-notebooklm-action-choose .${PREFIX}-notebooklm-item-title {
        font-size: 14px;
        font-weight: 500;
      }

      .${PREFIX}-notebooklm-item-meta {
        font-size: 11px;
        color: var(--${PREFIX}-muted);
      }

      .${PREFIX}-language-option {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: flex-start;
        padding: 8px 10px;
        border: 0;
        border-radius: 10px;
        background: transparent;
        color: var(--${PREFIX}-muted);
        font: inherit;
        font-size: 12px;
        line-height: 1.35;
        text-align: left;
        cursor: pointer;
        transition: background 150ms ease, color 150ms ease;
      }

      .${PREFIX}-language-option:hover {
        background: var(--${PREFIX}-hover-bg);
        color: var(--${PREFIX}-title);
      }

      .${PREFIX}-language-option.active {
        background: var(--${PREFIX}-active-bg);
        color: var(--${PREFIX}-title);
        font-weight: 600;
      }

      .${PREFIX}-panel-content {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        padding: 8px 8px 10px 10px;
      }

      .${PREFIX}-outline {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }

      .${PREFIX}-outline-item {
        padding: 8px 12px;
        cursor: pointer;
        transition: background 150ms ease, color 150ms ease, transform 150ms ease;
        border-radius: 10px;
        font-size: 13px;
        line-height: 1.45;
        color: var(--${PREFIX}-muted);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .${PREFIX}-outline-item.transcript {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 4px;
        white-space: normal;
        padding-top: 9px;
        padding-bottom: 9px;
      }

      .${PREFIX}-outline-item-time {
        font-size: 11px;
        line-height: 1.2;
        color: var(--${PREFIX}-muted);
        letter-spacing: 0.02em;
      }

      .${PREFIX}-outline-item-text {
        display: -webkit-box;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 3;
        overflow: hidden;
        line-height: 1.45;
      }

      .${PREFIX}-outline-item:hover {
        background: var(--${PREFIX}-hover-bg);
        color: var(--${PREFIX}-text);
        transform: translateX(-1px);
      }

      .${PREFIX}-outline-item.active {
        background: var(--${PREFIX}-active-bg);
        color: var(--${PREFIX}-title);
        font-weight: 600;
      }

      .${PREFIX}-outline-item.active .${PREFIX}-outline-item-time {
        color: inherit;
      }

      .${PREFIX}-outline-item.level-1 {
        padding-left: 12px;
        font-weight: 500;
      }

      .${PREFIX}-outline-item.level-2 {
        padding-left: 26px;
        font-size: 12px;
      }

      .${PREFIX}-outline-item.level-3 {
        padding-left: 40px;
        font-size: 12px;
        color: var(--${PREFIX}-muted);
      }

      .${PREFIX}-empty {
        padding: 18px 12px;
        text-align: center;
        color: var(--${PREFIX}-muted);
        font-size: 12px;
        line-height: 1.6;
      }

      .${PREFIX}-empty a {
        color: var(--${PREFIX}-text);
        font-weight: 700;
        text-decoration: underline;
        text-underline-offset: 2px;
      }

      .${PREFIX}-empty a:hover {
        opacity: 0.84;
      }

      .${PREFIX}-toast {
        position: absolute;
        right: 16px;
        bottom: 20px;
        max-width: min(280px, calc(100vw - 40px));
        padding: 10px 14px;
        border-radius: 14px;
        background: rgba(36, 30, 25, 0.94);
        color: rgba(248, 243, 236, 0.96);
        font-size: 12px;
        line-height: 1.4;
        box-shadow: 0 14px 32px rgba(0, 0, 0, 0.2);
        opacity: 0;
        transform: translateY(8px);
        transition: opacity 160ms ease, transform 180ms ease;
        pointer-events: none;
        z-index: 2;
      }

      .${PREFIX}-toast.show {
        opacity: 1;
        transform: translateY(0);
      }

      /* 滚动条样式 */
      .${PREFIX}-panel-content::-webkit-scrollbar {
        width: 6px;
      }

      .${PREFIX}-panel-content::-webkit-scrollbar-track {
        background: transparent;
      }

      .${PREFIX}-panel-content::-webkit-scrollbar-thumb {
        background: var(--${PREFIX}-scrollbar);
        border-radius: 3px;
      }

      .${PREFIX}-panel-content::-webkit-scrollbar-thumb:hover {
        background: var(--${PREFIX}-scrollbar-hover);
      }
    `;
  }

  /**
   * 获取 Shadow Root
   */
  getShadowRoot(): ShadowRoot | null {
    return this.shadowRoot;
  }

  /**
   * 获取容器元素
   */
  getContainer(): HTMLDivElement | null {
    return this.container;
  }

  /**
   * 应用运行时设置
   */
  applySettings(settings: Pick<PageNavSettings, 'triggerMode' | 'panelWidth' | 'theme'>): void {
    this.triggerMode = settings.triggerMode;
    this.theme = settings.theme;
    const width = Math.max(
      TRIGGER_CONFIG.PANEL_MIN_WIDTH,
      Math.min(TRIGGER_CONFIG.PANEL_MAX_WIDTH, settings.panelWidth)
    );
    this.container?.setAttribute('data-theme', this.theme);
    this.container?.style.setProperty(`--${PREFIX}-panel-width`, `${width}px`);
  }

  /**
   * 展开面板
   */
  expand(): void {
    if (!this.shadowRoot) return;
    this.cancelScheduledCollapse();
    if (this.isExpanded) {
      return;
    }
    this.isExpanded = true;
    const panel = this.shadowRoot.querySelector(`.${PREFIX}-panel`);
    if (panel) {
      panel.classList.add('expanded');
    }
    this.scheduleActiveItemReveal('center');
    this.onToggle?.(true);
  }

  /**
   * 收起面板
   */
  collapse(force = false): void {
    if (!this.shadowRoot) return;
    if (this.isPinned && !force) {
      return;
    }
    if (!this.isExpanded) {
      return;
    }
    this.isExpanded = false;
    this.isPointerInsidePanelContent = false;
    this.pendingActiveRevealMode = null;
    this.clearActiveRevealTimers();
    if (this.isShareMenuOpen) {
      this.closeShareMenu();
    }
    const panel = this.shadowRoot.querySelector(`.${PREFIX}-panel`);
    if (panel) {
      panel.classList.remove('expanded');
    }
    this.onToggle?.(false);
  }

  /**
   * 切换展开状态
   */
  toggle(): void {
    if (this.isExpanded) {
      this.collapse();
    } else {
      this.expand();
    }
  }

  /**
   * 获取展开状态
   */
  getExpanded(): boolean {
    return this.isExpanded;
  }

  /**
   * 根据当前目录更新右侧线条预览
   */
  updateTriggerPreview(items: OutlineItem[]): void {
    if (!this.shadowRoot) return;

    const trigger = this.shadowRoot.querySelector(`.${PREFIX}-trigger`);
    if (!trigger) return;

    const previewItems = this.getPreviewItems(items);
    const previewMarkup = previewItems
      .map((item, index) => {
        const width = this.getPreviewLineWidth(item.text, index);
        return `<span class="${PREFIX}-trigger-line" style="--line-width:${width}px" title="${this.escapeAttr(
          item.text
        )}"></span>`;
      })
      .join('');

    trigger.innerHTML = previewMarkup || this.getFallbackPreviewMarkup();
  }

  /**
   * 渲染面板内容
   */
  renderPanel(pageTitle: string, outlineItems: string): void {
    if (!this.shadowRoot) return;

    // 检查是否已有面板
    let panel = this.shadowRoot.querySelector(`.${PREFIX}-panel`);
    if (!panel) {
      // 创建面板
      panel = document.createElement('div');
      panel.className = `${PREFIX}-panel`;
      panel.innerHTML = `
        <div class="${PREFIX}-panel-header">
          <h2 class="${PREFIX}-panel-title">${pageTitle || this.getDefaultTitle()}</h2>
          <div class="${PREFIX}-panel-actions">
            ${this.getPanelActionsMarkup()}
          </div>
        </div>
        <div class="${PREFIX}-panel-content">
          <ul class="${PREFIX}-outline">${outlineItems}</ul>
        </div>
      `;

      // 添加到容器
      this.shadowRoot.appendChild(panel);

      // 绑定事件
      this.bindPanelEvents(panel);
    } else {
      // 更新面板内容
      const title = panel.querySelector(`.${PREFIX}-panel-title`);
      const outline = panel.querySelector(`.${PREFIX}-outline`);
      const actions = panel.querySelector(`.${PREFIX}-panel-actions`);
      if (title) title.textContent = pageTitle || this.getDefaultTitle();
      if (outline) outline.innerHTML = outlineItems;
      if (actions) actions.innerHTML = this.getPanelActionsMarkup();
    }

    this.updatePinButtonState();
    this.updateTranscriptLanguageControl();

    if (this.isPinned) {
      this.expand();
    }

    if (this.activeAnchorId) {
      this.setActiveItem(this.activeAnchorId);
      if (this.isExpanded) {
        this.scheduleActiveItemReveal('nearest');
      }
    }
  }

  /**
   * 绑定面板事件
   */
  private bindPanelEvents(panel: Element): void {
    const panelEl = panel as HTMLElement;
    if (panelEl.dataset.bound === 'true') {
      return;
    }
    panelEl.dataset.bound = 'true';
    const panelContent = panelEl.querySelector(`.${PREFIX}-panel-content`) as HTMLElement | null;

    // 面板 hover 时保持展开
    panel.addEventListener('mouseenter', () => {
      this.cancelScheduledCollapse();
      if (this.triggerMode === 'hover' || this.isPinned) {
        this.expand();
      }
    });

    // 鼠标移出时收起
    const handleMouseLeave = () => {
      if (this.triggerMode === 'hover' && !this.isPinned) {
        this.scheduleCollapse();
      }
    };

    panel.addEventListener('mouseleave', handleMouseLeave);

    if (panelContent) {
      panelContent.addEventListener('mouseenter', () => {
        this.isPointerInsidePanelContent = true;
      });
      panelContent.addEventListener('mouseleave', () => {
        this.isPointerInsidePanelContent = false;
        if (this.pendingActiveRevealMode && this.isExpanded) {
          const pendingMode = this.pendingActiveRevealMode;
          this.pendingActiveRevealMode = null;
          this.scheduleActiveItemReveal(pendingMode);
        }
      });
    }

    panel.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const languageControl = target.closest(`.${PREFIX}-language-control`);
      const notebookControl = target.closest(`.${PREFIX}-notebooklm-control`);
      if (this.isTranscriptLanguageMenuOpen && !languageControl) {
        this.isTranscriptLanguageMenuOpen = false;
        this.updateTranscriptLanguageControl();
      }
      if (this.isShareMenuOpen && !notebookControl) {
        this.closeShareMenu();
      }

      const pinButton = target.closest(`.${PREFIX}-panel-pin`);
      if (pinButton) {
        e.preventDefault();
        e.stopPropagation();
        this.isTranscriptLanguageMenuOpen = false;
        this.updateTranscriptLanguageControl();
        this.closeShareMenu();
        this.togglePin();
        return;
      }
      const languageButton = target.closest(`.${PREFIX}-panel-language`);
      if (languageButton) {
        e.preventDefault();
        e.stopPropagation();
        this.isTranscriptLanguageMenuOpen = !this.isTranscriptLanguageMenuOpen;
        this.updateTranscriptLanguageControl();
        return;
      }
      const languageOption = target.closest(`.${PREFIX}-language-option`);
      const languageValue = languageOption?.getAttribute('data-language');
      if (languageValue) {
        e.preventDefault();
        e.stopPropagation();
        this.isTranscriptLanguageMenuOpen = false;
        this.updateTranscriptLanguageControl();
        this.transcriptLanguageChangeHandler?.(languageValue);
        return;
      }
      const notebookButton = target.closest(`.${PREFIX}-panel-notebooklm`);
      if (notebookButton) {
        e.preventDefault();
        e.stopPropagation();
        this.isTranscriptLanguageMenuOpen = false;
        this.updateTranscriptLanguageControl();
        if (this.isShareMenuOpen) {
          this.closeShareMenu();
          return;
        }
        this.shareButtonClickHandler?.();
        return;
      }
      const notebookRootButton = target.closest(`.${PREFIX}-notebooklm-action-notebooklm`);
      if (notebookRootButton) {
        e.preventDefault();
        e.stopPropagation();
        this.shareMenuView = 'notebooklm';
        this.updateShareControl();
        return;
      }
      const chatGptButton = target.closest(`.${PREFIX}-notebooklm-action-chatgpt`);
      if (chatGptButton) {
        e.preventDefault();
        e.stopPropagation();
        this.shareChatGptHandler?.();
        return;
      }
      const claudeButton = target.closest(`.${PREFIX}-notebooklm-action-claude`);
      if (claudeButton) {
        e.preventDefault();
        e.stopPropagation();
        this.shareClaudeHandler?.();
        return;
      }
      const geminiButton = target.closest(`.${PREFIX}-notebooklm-action-gemini`);
      if (geminiButton) {
        e.preventDefault();
        e.stopPropagation();
        this.shareGeminiHandler?.();
        return;
      }
      const grokButton = target.closest(`.${PREFIX}-notebooklm-action-grok`);
      if (grokButton) {
        e.preventDefault();
        e.stopPropagation();
        this.shareGrokHandler?.();
        return;
      }
      const notebookCreateButton = target.closest(`.${PREFIX}-notebooklm-action-create`);
      if (notebookCreateButton) {
        e.preventDefault();
        e.stopPropagation();
        this.notebookLmCreateHandler?.();
        return;
      }
      const notebookChooseButton = target.closest(`.${PREFIX}-notebooklm-action-choose`);
      if (notebookChooseButton) {
        e.preventDefault();
        e.stopPropagation();
        this.notebookLmChooseHandler?.();
        return;
      }
      const notebookBackButton = target.closest(`.${PREFIX}-notebooklm-back`);
      if (notebookBackButton) {
        e.preventDefault();
        e.stopPropagation();
        this.shareMenuView = this.shareMenuView === 'choose' ? 'notebooklm' : 'root';
        this.notebookLmSearchQuery = '';
        this.updateShareControl();
        return;
      }
      const notebookItem = target.closest(`.${PREFIX}-notebooklm-item`);
      const notebookId = notebookItem?.getAttribute('data-notebook-id');
      if (notebookId) {
        e.preventDefault();
        e.stopPropagation();
        this.notebookLmNotebookSelectHandler?.(notebookId);
        return;
      }
      const downloadButton = target.closest(`.${PREFIX}-panel-download`);
      if (downloadButton) {
        e.preventDefault();
        e.stopPropagation();
        this.isTranscriptLanguageMenuOpen = false;
        this.updateTranscriptLanguageControl();
        this.closeShareMenu();
        this.downloadClickHandler?.();
        return;
      }
      const item = target.closest(`.${PREFIX}-outline-item`);
      const anchorId = item?.getAttribute('data-anchor');
      if (anchorId) {
        this.isTranscriptLanguageMenuOpen = false;
        this.updateTranscriptLanguageControl();
        this.closeShareMenu();
        this.outlineClickHandler?.(anchorId);
      }
    });

    panel.addEventListener('input', (e) => {
      const target = e.target as HTMLInputElement;
      if (!target.classList.contains(`${PREFIX}-notebooklm-search`)) {
        return;
      }

      this.notebookLmSearchQuery = target.value;
      this.updateNotebookLmResults();
    });
  }

  /**
   * 设置目录项点击回调
   */
  setOutlineClickHandler(handler: (anchorId: string) => void): void {
    this.outlineClickHandler = handler;
  }

  setDownloadClickHandler(handler: () => void): void {
    this.downloadClickHandler = handler;
  }

  setShareButtonClickHandler(handler: () => void): void {
    this.shareButtonClickHandler = handler;
  }

  setShareChatGptHandler(handler: () => void): void {
    this.shareChatGptHandler = handler;
  }

  setShareClaudeHandler(handler: () => void): void {
    this.shareClaudeHandler = handler;
  }

  setShareGeminiHandler(handler: () => void): void {
    this.shareGeminiHandler = handler;
  }

  setShareGrokHandler(handler: () => void): void {
    this.shareGrokHandler = handler;
  }

  setNotebookLmCreateHandler(handler: () => void): void {
    this.notebookLmCreateHandler = handler;
  }

  setNotebookLmChooseHandler(handler: () => void): void {
    this.notebookLmChooseHandler = handler;
  }

  setNotebookLmNotebookSelectHandler(handler: (notebookId: string) => void): void {
    this.notebookLmNotebookSelectHandler = handler;
  }

  setTranscriptLanguageChangeHandler(handler: (language: string) => void): void {
    this.transcriptLanguageChangeHandler = handler;
  }

  setTranscriptLanguageOptions(
    options: TranscriptLanguageOption[],
    currentLanguage: string | null
  ): void {
    this.transcriptLanguageOptions = options;
    this.currentTranscriptLanguage = currentLanguage;
    if (options.length === 0) {
      this.isTranscriptLanguageMenuOpen = false;
    }
    this.updateTranscriptLanguageControl();
  }

  setShareMenuState(
    state: Partial<{
      error: string | null;
      loading: boolean;
      notebooks: NotebookLmNotebookSummary[];
      open: boolean;
      sending: boolean;
      view: ShareMenuView;
    }>
  ): void {
    if (typeof state.open === 'boolean') {
      this.isShareMenuOpen = state.open;
      if (!state.open) {
        this.notebookLmSearchQuery = '';
      }
    }
    if (state.view) {
      this.shareMenuView = state.view;
      if (state.view !== 'choose') {
        this.notebookLmSearchQuery = '';
      }
    }
    if (typeof state.loading === 'boolean') {
      this.isNotebookLmLoading = state.loading;
    }
    if (typeof state.sending === 'boolean') {
      this.isShareSending = state.sending;
    }
    if (Object.prototype.hasOwnProperty.call(state, 'notebooks')) {
      this.notebookLmNotebooks = state.notebooks || [];
    }
    if (Object.prototype.hasOwnProperty.call(state, 'error')) {
      this.notebookLmError = state.error ?? null;
    }
    this.updateShareControl();
  }

  closeShareMenu(): void {
    this.isShareMenuOpen = false;
    this.shareMenuView = 'root';
    this.notebookLmSearchQuery = '';
    this.updateShareControl();
  }

  /**
   * 更新当前高亮项
   */
  setActiveItem(
    anchorId: string,
    options: { revealMode?: 'none' | 'nearest' | 'center' } = {}
  ): void {
    if (!this.shadowRoot) return;

    this.activeAnchorId = anchorId;
    const items = this.shadowRoot.querySelectorAll(`.${PREFIX}-outline-item`);
    items.forEach((item) => {
      if (item.getAttribute('data-anchor') === anchorId) {
        item.classList.add('active');
      } else {
        item.classList.remove('active');
      }
    });

    const revealMode = options.revealMode ?? (this.isExpanded ? 'nearest' : 'none');
    if (revealMode !== 'none') {
      this.scheduleActiveItemReveal(revealMode);
    }
  }

  /**
   * 显示空状态
   */
  renderEmpty(message?: string, title?: string): void {
    if (!this.shadowRoot) return;
    this.activeAnchorId = null;
    this.updateTriggerPreview([]);

    let panel = this.shadowRoot.querySelector(`.${PREFIX}-panel`);
    if (!panel) {
      this.renderPanel(
        title || this.getDefaultTitle(),
        `<div class="${PREFIX}-empty">${message || this.getEmptyStateMessage()}</div>`
      );
    } else {
      const titleEl = panel.querySelector(`.${PREFIX}-panel-title`);
      const outline = panel.querySelector(`.${PREFIX}-outline`);
      if (titleEl) {
        titleEl.textContent = title || this.getDefaultTitle();
      }
      if (outline) {
        if (outline instanceof HTMLElement) {
          outline.style.paddingTop = '0px';
          outline.style.paddingBottom = '0px';
        }
        outline.innerHTML = `<div class="${PREFIX}-empty">${message || this.getEmptyStateMessage()}</div>`;
      }
    }

    this.updateTranscriptLanguageControl();
  }

  /**
   * 创建触发器
   */
  createTrigger(): void {
    if (!this.shadowRoot) return;

    // 检查是否已有触发器
    if (this.shadowRoot.querySelector(`.${PREFIX}-trigger`)) return;

    const trigger = document.createElement('div');
    trigger.className = `${PREFIX}-trigger`;
    trigger.innerHTML = this.getFallbackPreviewMarkup();
    trigger.setAttribute('role', 'button');
    trigger.setAttribute('aria-label', this.getTriggerLabel());
    trigger.setAttribute('title', this.getTriggerLabel());

    trigger.addEventListener('click', () => {
      if (this.triggerMode === 'click') {
        this.toggle();
      }
    });

    trigger.addEventListener('mouseenter', () => {
      this.cancelScheduledCollapse();
      if (this.triggerMode === 'hover' && !this.isPinned) {
        this.expand();
      }
    });

    trigger.addEventListener('mouseleave', () => {
      if (this.triggerMode === 'hover' && !this.isPinned) {
        this.scheduleCollapse();
      }
    });

    this.shadowRoot.appendChild(trigger);
  }

  /**
   * 显示容器
   */
  show(): void {
    this.container?.classList.remove('hidden');
  }

  /**
   * 隐藏容器
   */
  hide(): void {
    this.collapse(true);
    this.container?.classList.add('hidden');
  }

  showToast(message: string): void {
    if (!message) {
      return;
    }

    if (!this.shadowRoot || !this.container) {
      this.init();
    }

    if (!this.shadowRoot || !this.container) {
      return;
    }

    const wasHidden = this.container.classList.contains('hidden');
    const wasToastOnly = this.container.classList.contains('toast-only');
    if (this.container.classList.contains('hidden')) {
      this.container.classList.remove('hidden');
      this.container.classList.add('toast-only');
    } else if (wasToastOnly) {
      this.container.classList.add('toast-only');
    }

    let toast = this.shadowRoot.querySelector(`.${PREFIX}-toast`) as HTMLDivElement | null;
    if (!toast) {
      toast = document.createElement('div');
      toast.className = `${PREFIX}-toast`;
      this.shadowRoot.appendChild(toast);
    }

    toast.textContent = message;
    toast.classList.add('show');

    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }

    this.toastTimer = window.setTimeout(() => {
      toast?.classList.remove('show');
      if (wasHidden || wasToastOnly) {
        this.container?.classList.remove('toast-only');
        this.container?.classList.add('hidden');
      }
      this.toastTimer = null;
    }, 1800);
  }

  private scheduleActiveItemReveal(mode: 'nearest' | 'center'): void {
    if (!this.shadowRoot || !this.activeAnchorId || !this.isExpanded) {
      return;
    }

    if (this.isPointerInsidePanelContent) {
      this.pendingActiveRevealMode = mode;
      return;
    }

    this.pendingActiveRevealMode = null;

    this.clearActiveRevealTimers();

    const runSync = () => {
      if (this.isExpanded) {
        this.syncActiveItemVisibility(mode);
      }
    };

    window.requestAnimationFrame(runSync);
    this.activeRevealTimers.push(
      window.setTimeout(runSync, 0),
      window.setTimeout(runSync, 120),
      window.setTimeout(runSync, 280)
    );
  }

  private clearActiveRevealTimers(): void {
    this.activeRevealTimers.forEach((timer) => {
      window.clearTimeout(timer);
    });
    this.activeRevealTimers = [];
  }

  private getDefaultTitle(): string {
    return getMessage('contentOutlineTitle', undefined, 'Outline');
  }

  private getEmptyStateMessage(): string {
    return getMessage('contentEmptyState', undefined, 'No outline structure detected');
  }

  private getTriggerLabel(): string {
    return getMessage('contentTriggerLabel', undefined, 'Open PageNav outline');
  }

  private getDownloadButtonLabel(): string {
    return getMessage(
      'contentDownloadMarkdown',
      undefined,
      'Download this page as Markdown'
    );
  }

  private getDownloadIconMarkup(): string {
    return `
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M10 3.5v7.25"></path>
        <path d="m6.8 8.75 3.2 3.35 3.2-3.35"></path>
        <path d="M4.5 14.5h11"></path>
      </svg>
    `;
  }

  private getShareButtonLabel(): string {
    return getMessage('contentShareButton', undefined, 'Share');
  }

  private getShareIconMarkup(): string {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M15.75 7.75a2.75 2.75 0 1 0-2.48-3.94L7.7 7.11a2.75 2.75 0 1 0 0 9.78l5.57 3.3a2.75 2.75 0 1 0 .74-1.25l-5.58-3.3a2.79 2.79 0 0 0 0-3.28l5.58-3.3a2.74 2.74 0 0 0 1.73.62Z"></path>
      </svg>
    `;
  }

  private getNotebookLmBackIconMarkup(): string {
    return `
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="m11.75 4.75-5 5 5 5"></path>
        <path d="M6.75 9.75h8.5"></path>
      </svg>
    `;
  }

  private getNotebookLmCreateIconMarkup(): string {
    return `
      <svg viewBox="0 0 20 20" aria-hidden="true" data-stroke="true">
        <path d="M10 3.5v13"></path>
        <path d="M3.5 10h13"></path>
      </svg>
    `;
  }

  private getNotebookLmChooseIconMarkup(): string {
    return `
      <svg viewBox="0 0 20 20" aria-hidden="true" data-stroke="true">
        <path d="M5.75 3.5h8.5v13l-4.25-2.5-4.25 2.5z"></path>
      </svg>
    `;
  }

  private getLegacyNotebookLmMenuIconMarkup(): string {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M11.999 3.14C5.372 3.14 0 8.588 0 15.312v5.828h2.212v-.58c0-2.728 2.178-4.938 4.866-4.938 2.688 0 4.866 2.21 4.866 4.937v.581h2.212v-.58c0-3.967-3.17-7.18-7.078-7.18a6.966 6.966 0 00-4.086 1.318C4.2 12.262 6.687 10.59 9.56 10.59c4.057 0 7.347 3.338 7.347 7.453v3.097h2.212v-3.097c0-5.355-4.28-9.698-9.56-9.698a9.438 9.438 0 00-6.217 2.332C4.984 7.528 8.244 5.383 12 5.383c5.406 0 9.788 4.446 9.788 9.93v5.827H24v-5.828C23.999 8.588 18.627 3.14 11.999 3.14z"></path>
      </svg>
    `;
  }

  private getChatGptMenuIconMarkup(): string {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 0 0-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 0 1 .476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 0 1 4.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 0 1-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 0 0 5.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0 0 10.205 0a5.947 5.947 0 0 0-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 0 0 4.162 1.713z"></path>
      </svg>
    `;
  }

  private getGeminiMenuIconMarkup(): string {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20.616 10.835a14.147 14.147 0 0 1-4.45-3.001 14.111 14.111 0 0 1-3.678-6.452.503.503 0 0 0-.975 0 14.134 14.134 0 0 1-3.679 6.452 14.155 14.155 0 0 1-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 0 0 0 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 0 1 4.45 3.001 14.112 14.112 0 0 1 3.679 6.453.502.502 0 0 0 .975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 0 1 3.001-4.45 14.113 14.113 0 0 1 6.453-3.678.503.503 0 0 0 0-.975 13.245 13.245 0 0 1-2.003-.678z"></path>
      </svg>
    `;
  }

  private getGrokMenuIconMarkup(): string {
    return `
      <svg viewBox="0 0 512 512" aria-hidden="true">
        <mask id="${PREFIX}-grok-mask" fill="white">
          <path d="M210.484 312.759L343.465 210.383C349.984 205.364 359.302 207.322 362.408 215.117C378.758 256.231 371.454 305.64 338.925 339.563C306.397 373.487 261.137 380.927 219.768 363.983L174.577 385.803C239.394 432.008 318.104 420.581 367.289 369.251C406.303 328.564 418.386 273.104 407.088 223.091L407.19 223.198C390.807 149.726 411.218 120.359 453.03 60.3072C454.02 58.8833 455.01 57.4595 456 56L400.978 113.382V113.204L210.45 312.794"></path>
          <path d="M183.042 337.641C136.519 291.294 144.54 219.567 184.236 178.203C213.59 147.59 261.683 135.096 303.666 153.464L348.755 131.75C340.632 125.627 330.221 119.042 318.275 114.414C264.277 91.2407 199.63 102.774 155.735 148.516C113.513 192.549 100.236 260.254 123.036 318.027C140.069 361.206 112.148 391.748 84.0229 422.575C74.0561 433.503 64.0553 444.431 56 456L183.007 337.677"></path>
        </mask>
        <path d="M210.484 312.759L343.465 210.383C349.984 205.364 359.302 207.322 362.408 215.117C378.758 256.231 371.454 305.64 338.925 339.563C306.397 373.487 261.137 380.927 219.768 363.983L174.577 385.803C239.394 432.008 318.104 420.581 367.289 369.251C406.303 328.564 418.386 273.104 407.088 223.091L407.19 223.198C390.807 149.726 411.218 120.359 453.03 60.3072C454.02 58.8833 455.01 57.4595 456 56L400.978 113.382V113.204L210.45 312.794" fill="currentColor"></path>
        <path d="M183.042 337.641C136.519 291.294 144.54 219.567 184.236 178.203C213.59 147.59 261.683 135.096 303.666 153.464L348.755 131.75C340.632 125.627 330.221 119.042 318.275 114.414C264.277 91.2407 199.63 102.774 155.735 148.516C113.513 192.549 100.236 260.254 123.036 318.027C140.069 361.206 112.148 391.748 84.0229 422.575C74.0561 433.503 64.0553 444.431 56 456L183.007 337.677" fill="currentColor"></path>
        <path d="M343.465 210.383L344.38 211.571L343.465 210.383ZM362.408 215.117L363.802 214.563L362.408 215.117ZM219.768 363.983L220.337 362.594L219.768 363.983ZM174.577 385.803L173.924 384.453L174.577 385.803ZM367.289 369.251L366.207 368.213L367.289 369.251ZM407.088 223.091L408.171 222.053L407.088 223.091ZM407.19 223.198L406.108 224.236L407.19 223.198ZM453.03 60.3072L454.262 61.1643L453.03 60.3072ZM456 56L457.241 56.842L456 56ZM400.978 113.382H399.478V117.113L402.061 114.42L400.978 113.382ZM400.978 113.204H402.478V109.46L399.893 112.168L400.978 113.204ZM184.236 178.203L185.318 179.242L184.236 178.203ZM303.666 153.464L303.065 154.838L303.666 153.464ZM348.755 131.75L349.406 133.101L348.755 131.75ZM318.275 114.414L317.683 115.793L318.275 114.414ZM155.735 148.516L154.653 147.477L155.735 148.516ZM123.036 318.027L124.432 317.477L123.036 318.027ZM84.0229 422.575L82.9148 421.564L84.0229 422.575ZM56 456L54.769 455.143L56 456ZM210.484 312.759L211.399 313.948L344.38 211.571L343.465 210.383L342.55 209.194L209.569 311.57L210.484 312.759ZM343.465 210.383L344.38 211.571C350.204 207.087 358.32 208.909 361.015 215.672L362.408 215.117L363.802 214.562C360.285 205.734 349.764 203.64 342.55 209.194L343.465 210.383ZM362.408 215.117L361.015 215.671C377.163 256.279 369.936 305.055 337.842 338.525L338.925 339.563L340.008 340.601C372.972 306.224 380.353 256.183 363.802 214.563L362.408 215.117ZM338.925 339.563L337.842 338.525C305.769 371.974 261.175 379.321 220.337 362.594L219.768 363.983L219.2 365.371C261.099 382.532 307.024 375 340.008 340.601L338.925 339.563ZM219.768 363.983L219.116 362.632L173.924 384.453L174.577 385.803L175.229 387.154L220.42 365.333L219.768 363.983ZM174.577 385.803L173.706 387.025C239.15 433.675 318.689 422.14 368.372 370.289L367.289 369.251L366.206 368.213C317.52 419.023 239.639 430.34 175.447 384.582L174.577 385.803ZM367.289 369.251L368.372 370.289C407.764 329.208 419.95 273.221 408.551 222.76L407.088 223.091L405.625 223.421C416.822 272.987 404.842 327.92 366.207 368.213L367.289 369.251ZM407.088 223.091L406.005 224.129L406.108 224.236L407.19 223.198L408.273 222.16L408.171 222.053L407.088 223.091ZM407.19 223.198L408.654 222.871C400.505 186.325 401.538 160.91 409.705 137.209C417.905 113.414 433.319 91.2421 454.262 61.1643L453.03 60.3072L451.799 59.4501C430.929 89.4239 415.232 111.961 406.869 136.231C398.473 160.594 397.492 186.599 405.726 223.524L407.19 223.198ZM453.03 60.3072L454.262 61.1634C455.251 59.7406 456.246 58.3097 457.241 56.842L456 56L454.759 55.158C453.774 56.6092 452.789 58.0261 451.799 59.451L453.03 60.3072ZM456 56L454.917 54.9618L399.896 112.344L400.978 113.382L402.061 114.42L457.083 57.0382L456 56ZM400.978 113.382H402.478V113.204H400.978H399.478V113.382H400.978ZM183.042 337.641L184.1 336.578C138.255 290.907 146.087 220.121 185.318 179.242L184.236 178.203L183.154 177.165C142.993 219.012 134.782 291.681 181.983 338.704L183.042 337.641ZM184.236 178.203L185.319 179.242C214.275 149.044 261.706 136.743 303.065 154.838L303.666 153.464L304.267 152.09C261.66 133.449 212.906 146.137 183.154 177.165L184.236 178.203ZM303.666 153.464L304.317 154.815L349.406 133.101L348.755 131.75L348.105 130.398L303.015 152.112L303.666 153.464ZM348.755 131.75L349.658 130.552C341.462 124.374 330.93 117.708 318.817 113.015L318.275 114.414L317.733 115.813C329.513 120.376 339.802 126.88 347.853 132.948L348.755 131.75ZM318.275 114.414L318.867 113.036C264.299 89.6178 198.984 101.281 154.653 147.477L155.735 148.516L156.818 149.554C200.276 104.267 264.255 92.8636 317.683 115.793L318.275 114.414ZM155.735 148.516L154.653 147.478C112.02 191.939 98.6279 260.265 121.641 318.578L123.036 318.027L124.432 317.477C101.844 260.242 115.006 193.159 156.818 149.554L155.735 148.516ZM123.036 318.027L121.641 318.578C129.98 339.717 127.326 357.704 119.12 374.267C110.865 390.928 97.0134 406.111 82.9148 421.564L84.0229 422.575L85.131 423.586C99.1576 408.212 113.329 392.711 121.808 375.599C130.335 358.389 133.125 339.516 124.432 317.477L123.036 318.027ZM84.0229 422.575L82.9146 421.564C72.9633 432.475 62.8911 443.478 54.769 455.143L56 456L57.231 456.857C65.2195 445.384 75.149 434.531 85.1312 423.586L84.0229 422.575ZM56 456L57.0225 457.098L184.03 338.774L183.007 337.677L181.985 336.579L54.9775 454.902L56 456ZM400.978 113.204L399.893 112.168L209.365 311.759L210.45 312.794L211.535 313.83L402.063 114.24L400.978 113.204Z" mask="url(#${PREFIX}-grok-mask)"></path>
      </svg>
    `;
  }

  private getClaudeMenuIconMarkup(): string {
    return `
      <svg viewBox="0 0 248 248" aria-hidden="true">
        <path d="M52.4285 162.873L98.7844 136.879L99.5485 134.602L98.7844 133.334H96.4921L88.7237 132.862L62.2346 132.153L39.3113 131.207L17.0249 130.026L11.4214 128.844L6.2 121.873L6.7094 118.447L11.4214 115.257L18.171 115.847L33.0711 116.911L55.485 118.447L71.6586 119.392L95.728 121.873H99.5485L100.058 120.337L98.7844 119.392L97.7656 118.447L74.5877 102.732L49.4995 86.1905L36.3823 76.62L29.3779 71.7757L25.8121 67.2858L24.2839 57.3608L30.6515 50.2716L39.3113 50.8623L41.4763 51.4531L50.2636 58.1879L68.9842 72.7209L93.4357 90.6804L97.0015 93.6343L98.4374 92.6652L98.6571 91.9801L97.0015 89.2625L83.757 65.2772L69.621 40.8192L63.2534 30.6579L61.5978 24.632C60.9565 22.1032 60.579 20.0111 60.579 17.4246L67.8381 7.49965L71.9133 6.19995L81.7193 7.49965L85.7946 11.0443L91.9074 24.9865L101.714 46.8451L116.996 76.62L121.453 85.4816L123.873 93.6343L124.764 96.1155H126.292V94.6976L127.566 77.9197L129.858 57.3608L132.15 30.8942L132.915 23.4505L136.608 14.4708L143.994 9.62643L149.725 12.344L154.437 19.0788L153.8 23.4505L150.998 41.6463L145.522 70.1215L141.957 89.2625H143.994L146.414 86.7813L156.093 74.0206L172.266 53.698L179.398 45.6635L187.803 36.802L193.152 32.5484H203.34L210.726 43.6549L207.415 55.1159L196.972 68.3492L188.312 79.5739L175.896 96.2095L168.191 109.585L168.882 110.689L170.738 110.53L198.755 104.504L213.91 101.787L231.994 98.7149L240.144 102.496L241.036 106.395L237.852 114.311L218.495 119.037L195.826 123.645L162.07 131.592L161.696 131.893L162.137 132.547L177.36 133.925L183.855 134.279H199.774L229.447 136.524L237.215 141.605L241.8 147.867L241.036 152.711L229.065 158.737L213.019 154.956L175.45 145.977L162.587 142.787H160.805V143.85L171.502 154.366L191.242 172.089L215.82 195.011L217.094 200.682L213.91 205.172L210.599 204.699L188.949 188.394L180.544 181.069L161.696 165.118H160.422V166.772L164.752 173.152L187.803 207.771L188.949 218.405L187.294 221.832L181.308 223.959L174.813 222.777L161.187 203.754L147.305 182.486L136.098 163.345L134.745 164.2L128.075 235.42L125.019 239.082L117.887 241.8L111.902 237.31L108.718 229.984L111.902 215.452L115.722 196.547L118.779 181.541L121.58 162.873L123.291 156.636L123.14 156.219L121.773 156.449L107.699 175.752L86.304 204.699L69.3663 222.777L65.291 224.431L58.2867 220.768L58.9235 214.27L62.8713 208.48L86.304 178.705L100.44 160.155L109.551 149.507L109.462 147.967L108.959 147.924L46.6977 188.512L35.6182 189.93L30.7788 185.44L31.4156 178.115L33.7079 175.752L52.4285 162.873Z"></path>
      </svg>
    `;
  }

  private getPanelActionsMarkup(): string {
    const currentOption =
      this.transcriptLanguageOptions.find((option) => option.value === this.currentTranscriptLanguage) ||
      this.transcriptLanguageOptions[0] ||
      null;
    const languageLabel = currentOption?.shortLabel || 'EN';
    const languageTitle = currentOption?.label || this.getTranscriptLanguageButtonLabel();
    const languageControlMarkup =
      this.transcriptLanguageOptions.length > 0
        ? `
      <div class="${PREFIX}-language-control">
        <button class="${PREFIX}-panel-action ${PREFIX}-panel-language" type="button" aria-haspopup="menu" aria-expanded="${this.isTranscriptLanguageMenuOpen}" aria-label="${this.escapeAttr(languageTitle)}" title="${this.escapeAttr(languageTitle)}">
          <span class="${PREFIX}-panel-language-label">${this.escapeHtml(languageLabel)}</span>
          <svg class="${PREFIX}-panel-language-caret" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.25 4.5 6 8l3.75-3.5"></path>
          </svg>
        </button>
        <div class="${PREFIX}-language-menu${this.isTranscriptLanguageMenuOpen ? '' : ' hidden'}" role="menu">
          ${this.transcriptLanguageOptions
            .map((option) => {
              const activeClass =
                option.value === this.currentTranscriptLanguage ? ` ${PREFIX}-language-option active` : ` ${PREFIX}-language-option`;
              return `<button class="${activeClass.trim()}" type="button" role="menuitemradio" aria-checked="${option.value === this.currentTranscriptLanguage}" data-language="${this.escapeAttr(option.value)}">${this.escapeHtml(option.label)}</button>`;
            })
            .join('')}
        </div>
      </div>
    `
        : '';

    return `
      ${languageControlMarkup}
      <button class="${PREFIX}-panel-action ${PREFIX}-panel-pin" type="button"></button>
      ${this.getShareControlMarkup()}
      <button class="${PREFIX}-panel-action ${PREFIX}-panel-download" type="button" aria-label="${this.escapeAttr(
        this.getDownloadButtonLabel()
      )}" title="${this.escapeAttr(this.getDownloadButtonLabel())}">
        ${this.getDownloadIconMarkup()}
      </button>
    `;
  }

  private updateTranscriptLanguageControl(): void {
    const actions = this.shadowRoot?.querySelector(`.${PREFIX}-panel-actions`);
    if (!actions) {
      return;
    }

    const currentButton = actions.querySelector(`.${PREFIX}-panel-language`);
    if (!currentButton) {
      return;
    }

    const menu = actions.querySelector(`.${PREFIX}-language-menu`);
    const shouldShow = this.transcriptLanguageOptions.length > 0;
    currentButton.toggleAttribute('disabled', !shouldShow);
    currentButton.setAttribute('aria-expanded', String(shouldShow && this.isTranscriptLanguageMenuOpen));
    if (menu) {
      menu.classList.toggle('hidden', !shouldShow || !this.isTranscriptLanguageMenuOpen);
    }
  }

  private updateShareControl(): void {
    const actions = this.shadowRoot?.querySelector(`.${PREFIX}-panel-actions`);
    if (!actions) {
      return;
    }

    const control = actions.querySelector(`.${PREFIX}-notebooklm-control`);
    if (!control) {
      return;
    }

    control.outerHTML = this.getShareControlMarkup();
  }

  private updateNotebookLmResults(): void {
    const results = this.shadowRoot?.querySelector(`.${PREFIX}-notebooklm-results`);
    if (!(results instanceof HTMLElement)) {
      return;
    }

    results.innerHTML = this.getNotebookLmResultsMarkup();
  }

  private getShareControlMarkup(): string {
    const isExpanded = this.isShareMenuOpen;
    const label = this.getShareButtonLabel();
    return `
      <div class="${PREFIX}-notebooklm-control">
        <button class="${PREFIX}-panel-action ${PREFIX}-panel-notebooklm${
          isExpanded ? ` ${PREFIX}-panel-action active` : ''
        }" type="button" aria-haspopup="menu" aria-expanded="${isExpanded}" aria-label="${this.escapeAttr(
          label
        )}" title="${this.escapeAttr(label)}">
          ${this.getShareIconMarkup()}
        </button>
        <div class="${PREFIX}-notebooklm-menu${isExpanded ? '' : ' hidden'}" role="menu">
          ${this.getNotebookLmMenuMarkup()}
        </div>
      </div>
    `;
  }

  private getShareActionMarkup(options: {
    actionClass: string;
    iconMarkup: string;
    meta?: string;
    title: string;
  }): string {
    const metaMarkup = options.meta
      ? `<span class="${PREFIX}-notebooklm-item-meta">${this.escapeHtml(options.meta)}</span>`
      : '';
    return `
      <button class="${PREFIX}-notebooklm-action ${options.actionClass}" type="button" ${
        this.isShareSending ? 'disabled' : ''
      }>
        <span class="${PREFIX}-notebooklm-item-icon">${options.iconMarkup}</span>
        <span class="${PREFIX}-notebooklm-item-copy">
          <span class="${PREFIX}-notebooklm-item-title">${this.escapeHtml(options.title)}</span>
          ${metaMarkup}
        </span>
      </button>
    `;
  }

  private getNotebookLmMenuMarkup(): string {
    if (this.shareMenuView === 'choose') {
      const backLabel = getMessage('contentNotebookLmBack', undefined, 'Back');
      return `
        <div class="${PREFIX}-notebooklm-pane">
          <div class="${PREFIX}-notebooklm-row">
            <button class="${PREFIX}-notebooklm-back" type="button" aria-label="${this.escapeAttr(
              backLabel
            )}" title="${this.escapeAttr(backLabel)}">
              ${this.getNotebookLmBackIconMarkup()}
            </button>
            <input class="${PREFIX}-notebooklm-search" type="text" value="${this.escapeAttr(
              this.notebookLmSearchQuery
            )}" placeholder="${this.escapeAttr(
              getMessage('contentNotebookLmSearch', undefined, 'Search notebooks...')
            )}" />
          </div>
          <div class="${PREFIX}-notebooklm-results">${this.getNotebookLmResultsMarkup()}</div>
        </div>
      `;
    }

    if (this.shareMenuView === 'notebooklm') {
      const backLabel = getMessage('contentNotebookLmBack', undefined, 'Back');
      return `
        <div class="${PREFIX}-notebooklm-pane">
          <div class="${PREFIX}-notebooklm-row">
            <button class="${PREFIX}-notebooklm-back" type="button" aria-label="${this.escapeAttr(
              backLabel
            )}" title="${this.escapeAttr(backLabel)}">
              ${this.getNotebookLmBackIconMarkup()}
            </button>
            <div class="${PREFIX}-notebooklm-item-copy">
              <span class="${PREFIX}-notebooklm-item-title">${this.escapeHtml(
                getMessage('contentSendToNotebookLm', undefined, 'Send to NotebookLM')
              )}</span>
            </div>
          </div>
          <div class="${PREFIX}-notebooklm-actions">
            ${this.getShareActionMarkup({
              actionClass: `${PREFIX}-notebooklm-action-create`,
              iconMarkup: this.getNotebookLmCreateIconMarkup(),
              title: getMessage('contentNotebookLmCreate', undefined, 'Create New Notebook'),
            })}
            ${this.getShareActionMarkup({
              actionClass: `${PREFIX}-notebooklm-action-choose`,
              iconMarkup: this.getNotebookLmChooseIconMarkup(),
              title: getMessage('contentNotebookLmChoose', undefined, 'Choose Notebook'),
            })}
          </div>
        </div>
      `;
    }

    return `
      <div class="${PREFIX}-notebooklm-pane">
        <div class="${PREFIX}-notebooklm-actions">
          ${this.getShareActionMarkup({
            actionClass: `${PREFIX}-notebooklm-action-notebooklm`,
            iconMarkup: this.getLegacyNotebookLmMenuIconMarkup(),
            title: getMessage('contentSendToNotebookLm', undefined, 'Send to NotebookLM'),
          })}
          ${this.getShareActionMarkup({
            actionClass: `${PREFIX}-notebooklm-action-chatgpt`,
            iconMarkup: this.getChatGptMenuIconMarkup(),
            title: getMessage('contentSendToChatGpt', undefined, 'Send to ChatGPT'),
          })}
          ${this.getShareActionMarkup({
            actionClass: `${PREFIX}-notebooklm-action-claude`,
            iconMarkup: this.getClaudeMenuIconMarkup(),
            title: getMessage('contentSendToClaude', undefined, 'Send to Claude'),
          })}
          ${this.getShareActionMarkup({
            actionClass: `${PREFIX}-notebooklm-action-gemini`,
            iconMarkup: this.getGeminiMenuIconMarkup(),
            title: getMessage('contentSendToGemini', undefined, 'Send to Gemini'),
          })}
          ${this.getShareActionMarkup({
            actionClass: `${PREFIX}-notebooklm-action-grok`,
            iconMarkup: this.getGrokMenuIconMarkup(),
            title: getMessage('contentSendToGrok', undefined, 'Send to Grok'),
          })}
        </div>
      </div>
    `;
  }

  private getNotebookLmResultsMarkup(): string {
    if (this.notebookLmError) {
      return `<div class="${PREFIX}-notebooklm-status">${this.escapeHtml(this.notebookLmError)}</div>`;
    }

    if (this.isNotebookLmLoading) {
      return `<div class="${PREFIX}-notebooklm-status">${this.escapeHtml(
        getMessage('contentNotebookLmLoading', undefined, 'Loading notebooks...')
      )}</div>`;
    }

    const notebooks = this.getFilteredNotebookLmNotebooks();
    if (notebooks.length === 0) {
      return `<div class="${PREFIX}-notebooklm-status">${this.escapeHtml(
        getMessage('contentNotebookLmEmpty', undefined, 'No notebooks found.')
      )}</div>`;
    }

    return notebooks
      .map(
        (notebook) => `
          <button class="${PREFIX}-notebooklm-item" type="button" data-notebook-id="${this.escapeAttr(
            notebook.id
          )}" ${this.isShareSending ? 'disabled' : ''}>
            <span class="${PREFIX}-notebooklm-item-icon">${this.escapeHtml(notebook.emoji || '📔')}</span>
            <span class="${PREFIX}-notebooklm-item-copy">
              <span class="${PREFIX}-notebooklm-item-title">${this.escapeHtml(notebook.name)}</span>
              <span class="${PREFIX}-notebooklm-item-meta">${this.escapeHtml(
                `${notebook.sources} source${notebook.sources === 1 ? '' : 's'}`
              )}</span>
            </span>
          </button>
        `
      )
      .join('');
  }

  private getFilteredNotebookLmNotebooks(): NotebookLmNotebookSummary[] {
    const query = this.notebookLmSearchQuery.trim().toLowerCase();
    if (!query) {
      return this.notebookLmNotebooks;
    }

    return this.notebookLmNotebooks.filter((notebook) =>
      notebook.name.toLowerCase().includes(query)
    );
  }

  private getTranscriptLanguageButtonLabel(): string {
    return getMessage('contentTranscriptLanguage', undefined, 'Transcript language');
  }

  private togglePin(): void {
    this.isPinned = !this.isPinned;
    this.container?.classList.toggle('pinned', this.isPinned);
    this.updatePinButtonState();
    if (this.isPinned) {
      this.expand();
    }
  }

  private updatePinButtonState(): void {
    this.container?.classList.toggle('pinned', this.isPinned);

    const pinButton = this.shadowRoot?.querySelector(
      `.${PREFIX}-panel-pin`
    ) as HTMLButtonElement | null;
    if (!pinButton) {
      return;
    }

    const label = this.isPinned ? this.getUnpinButtonLabel() : this.getPinButtonLabel();
    pinButton.classList.toggle('active', this.isPinned);
    pinButton.setAttribute('aria-pressed', String(this.isPinned));
    pinButton.setAttribute('aria-label', label);
    pinButton.setAttribute('title', label);
    pinButton.innerHTML = this.getPinIconMarkup();
  }

  private getPinButtonLabel(): string {
    return getMessage('contentPinPanel', undefined, 'Keep panel visible');
  }

  private getUnpinButtonLabel(): string {
    return getMessage('contentUnpinPanel', undefined, 'Stop keeping panel visible');
  }

  private getPinIconMarkup(): string {
    return `
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M6.5 3.75h7"></path>
        <path d="M8 3.75v4.1l-2.2 2.2h8.4L12 7.85v-4.1"></path>
        <path d="M10 10.05v6.2"></path>
      </svg>
    `;
  }

  private syncActiveItemVisibility(mode: 'nearest' | 'center'): void {
    if (!this.shadowRoot || !this.activeAnchorId) {
      return;
    }

    const panelContent = this.shadowRoot.querySelector(`.${PREFIX}-panel-content`);
    if (!(panelContent instanceof HTMLElement)) {
      return;
    }

    const items = this.shadowRoot.querySelectorAll(`.${PREFIX}-outline-item`);
    const activeItem = Array.from(items).find(
      (item) => item.getAttribute('data-anchor') === this.activeAnchorId
    );
    if (!(activeItem instanceof HTMLElement)) {
      return;
    }

    const panelRect = panelContent.getBoundingClientRect();
    const itemRect = activeItem.getBoundingClientRect();
    const itemTop = panelContent.scrollTop + (itemRect.top - panelRect.top);
    const itemBottom = itemTop + activeItem.offsetHeight;
    const itemCenter = itemTop + activeItem.offsetHeight / 2;
    const maxScrollTop = Math.max(0, panelContent.scrollHeight - panelContent.clientHeight);
    let targetTop = panelContent.scrollTop;

    if (mode === 'center') {
      targetTop = Math.max(0, Math.min(itemCenter - panelContent.clientHeight / 2, maxScrollTop));
    } else {
      const topEdge = panelContent.scrollTop;
      const bottomEdge = topEdge + panelContent.clientHeight;
      const padding = 12;

      if (itemTop < topEdge + padding) {
        targetTop = Math.max(0, itemTop - padding);
      } else if (itemBottom > bottomEdge - padding) {
        targetTop = Math.min(maxScrollTop, itemBottom - panelContent.clientHeight + padding);
      } else {
        return;
      }
    }

    if (Math.abs(panelContent.scrollTop - targetTop) < 1) {
      return;
    }

    panelContent.scrollTop = targetTop;
  }

  private scheduleCollapse(): void {
    this.cancelScheduledCollapse();
    this.collapseTimer = window.setTimeout(() => {
      this.collapse();
      this.collapseTimer = null;
    }, TRIGGER_CONFIG.HOVER_DELAY);
  }

  private cancelScheduledCollapse(): void {
    if (this.collapseTimer !== null) {
      window.clearTimeout(this.collapseTimer);
      this.collapseTimer = null;
    }
  }

  private getPreviewItems(items: OutlineItem[]): OutlineItem[] {
    if (items.length === 0) {
      return [];
    }

    const highestLevel = Math.min(...items.map((item) => item.level));
    return items.filter((item) => item.level === highestLevel).slice(0, 7);
  }

  private getPreviewLineWidth(text: string, index: number): number {
    const base = 18 + Math.min(text.length, 22);
    const offsets = [0, -8, -3, -10, -5, -12, -6];
    return Math.max(14, Math.min(36, base + (offsets[index] ?? 0)));
  }

  private getFallbackPreviewMarkup(): string {
    const widths = [30, 24, 27, 21, 25, 19];
    return widths
      .map((width) => `<span class="${PREFIX}-trigger-line" style="--line-width:${width}px"></span>`)
      .join('');
  }

  private escapeAttr(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  private escapeHtml(text: string): string {
    return this.escapeAttr(text).replace(/>/g, '&gt;');
  }

  /**
   * 销毁容器
   */
  destroy(): void {
    this.cancelScheduledCollapse();
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (this.container) {
      this.container.remove();
      this.container = null;
      this.shadowRoot = null;
    }
  }
}
