import type { OutlineItem, OutlineAnalysisResult } from '../../shared/types';
import {
  CONTAINER_KEYWORDS,
  HEADING_LEVELS,
  MAX_OUTLINE_LEVEL,
} from '../../shared/constants';
import {
  findScrollContainer,
  generateSlug,
  hashString,
  isElementVisible,
  getElementText,
  getElementPath,
} from '../../shared/dom';
import { getMessage } from '../../shared/i18n';
import { logger } from '../../shared/log';

const GENERATED_ANCHOR_ATTR = 'data-pagenav-generated-anchor';
const GENERATED_ANCHOR_PREFIX = 'pn-heading';

/**
 * 页面结构分析器
 * 负责识别主内容区域和提取标题节点
 */
export class OutlineAnalyzer {
  private container: Element | null = null;
  private scrollContainer: HTMLElement | null = null;
  private headings: OutlineItem[] = [];
  private pageTitle = '';
  private analysisSource: OutlineAnalysisResult['source'] = 'native-headings';
  private adaptedBy: string | undefined;
  private diagnostics: string[] = [];
  private static readonly PRIORITY_CONTENT_SELECTORS = [
    '#js_content',
    '.rich_media_content',
    '.rich_media_area_primary',
    '.rich_media_area_primary_inner',
    '.rich_media_wrp',
    '[data-testid="post-container"]',
    '[data-testid="profile-main"]',
    'shreddit-post',
    'main',
    'article',
    '[role="article"]',
    '[role="main"]',
  ];
  private static readonly ROLE_HEADING_SELECTOR =
    '[role="heading"][aria-level]:not([aria-hidden="true"])';
  private static readonly REDDIT_FEED_TITLE_SELECTORS = [
    'shreddit-post a[slot="title"]',
    'shreddit-post h1[slot="title"]',
    'shreddit-post div[slot="title"]',
    '[data-testid="post-container"] a[slot="title"]',
    '[data-testid="post-container"] h1[slot="title"]',
    '[data-testid="post-container"] div[slot="title"]',
  ];
  private static readonly REDDIT_THREAD_TITLE_SELECTORS = [
    '[slot="title"][id^="post-title-"]',
    'h1[slot="title"]',
    'div[slot="title"]',
  ];
  private static readonly CONTENT_CANDIDATE_SELECTOR =
    'div, section, main, article, [role="article"], [role="main"], shreddit-post';
  private static readonly GITHUB_CONTENT_SELECTORS = [
    '#readme .markdown-body',
    '[data-testid="readme"] .markdown-body',
    '#readme',
    '[data-testid="readme"]',
    'article.markdown-body',
    '.markdown-body',
  ];
  private static readonly CHATGPT_ROLE_LABELS = [
    /^you said:?$/i,
    /^chatgpt said:?$/i,
  ];
  private static readonly GEMINI_ROLE_DISPLAY_LABELS = {
    user: 'You said',
    assistant: 'Gemini said',
  } as const;

  /**
   * 分析页面结构
   */
  analyze(): OutlineAnalysisResult {
    logger.debug('Starting page analysis...');
    this.analysisSource = 'native-headings';
    this.adaptedBy = undefined;
    this.diagnostics = [];
    // Remove PageNav-generated ids before extracting headings so element paths
    // and hashes are based on the page structure, not a previous scan.
    this.clearGeneratedAnchors();

    // 1. 识别主内容区域
    this.container = this.findContentContainer();
    if (!this.container) {
      logger.debug('No content container found, using body');
      this.container = document.body;
    }
    this.scrollContainer = findScrollContainer(this.container);

    // 2. 获取页面标题
    this.pageTitle = this.getPageTitle();

    // 3. 提取标题节点
    const extracted = this.extractHeadings();
    const rawHeadings = extracted.items;
    this.analysisSource = extracted.source;
    this.adaptedBy = extracted.adaptedBy;
    this.diagnostics = extracted.diagnostics;

    // 4. 过滤噪音
    const filteredHeadings = this.filterNoise(rawHeadings);

    // 5. 规范化层级
    this.headings = this.normalizeLevels(filteredHeadings);

    // 6. 生成锚点
    this.generateAnchors();

    logger.debug(`Analysis complete. Found ${this.headings.length} headings`);

    return {
      pageTitle: this.pageTitle,
      scrollContainerType: this.scrollContainer ? 'element' : 'window',
      scrollContainerSelector: this.scrollContainer
        ? getElementPath(this.scrollContainer)
        : undefined,
      items: this.headings,
      source: this.analysisSource,
      adaptedBy: this.adaptedBy,
      diagnostics: this.diagnostics,
    };
  }

  /**
   * 查找主内容容器
   */
  private findContentContainer(): Element | null {
    const searchRoots = this.collectSearchRoots();

    if (this.isGitHubPage()) {
      for (const selector of OutlineAnalyzer.GITHUB_CONTENT_SELECTORS) {
        for (const root of searchRoots) {
          const el = root.querySelector(selector);
          if (el && this.hasSignificantContent(el)) {
            logger.debug(`Found GitHub content container: ${selector}`);
            return el;
          }
        }
      }
    }

    // 1. 优先尝试稳定的正文容器，包含微信文章等常见内容区
    for (const selector of OutlineAnalyzer.PRIORITY_CONTENT_SELECTORS) {
      for (const root of searchRoots) {
        const el = root.querySelector(selector);
        if (el && this.hasSignificantContent(el)) {
          logger.debug(`Found content container: ${selector}`);
          return el;
        }
      }
    }

    // 2. 启发式评分
    const candidates = this.scoreContainers();

    if (candidates.length > 0) {
      const best = candidates[0];
      logger.debug(`Best container: ${best.selector} (score: ${best.score})`);
      return best.element;
    }

    return null;
  }

  /**
   * 检查元素是否包含显著内容
   */
  private hasSignificantContent(el: Element): boolean {
    const textLength = el.textContent?.length || 0;
    const headingCount = el.querySelectorAll('h1, h2, h3, h4, h5, h6').length;
    const roleHeadingCount = el.querySelectorAll(OutlineAnalyzer.ROLE_HEADING_SELECTOR).length;
    const redditTitleCount = this.isRedditPage()
      ? el.querySelectorAll('[slot="title"]').length
      : 0;
    const paragraphCount = el.querySelectorAll('p').length;
    const postCount = this.isRedditPage() ? el.querySelectorAll('shreddit-post').length : 0;

    if (this.isRedditPage() && postCount >= 2 && redditTitleCount >= 2) {
      return true;
    }

    return (
      textLength > 500 &&
      (headingCount > 0 || roleHeadingCount > 0 || redditTitleCount > 0 || paragraphCount > 3)
    );
  }

  /**
   * 对候选容器进行评分
   */
  private scoreContainers(): { element: Element; score: number; selector: string }[] {
    const candidates: { element: Element; score: number; selector: string }[] = [];
    const seen = new Set<Element>();
    const searchRoots = this.collectSearchRoots();

    // 查找所有可能的容器
    const allElements = searchRoots.flatMap((root) =>
      Array.from(root.querySelectorAll(OutlineAnalyzer.CONTENT_CANDIDATE_SELECTOR))
    );

    for (const el of allElements) {
      if (seen.has(el)) continue;
      seen.add(el);

      const selector = this.getElementSelector(el);
      if (!selector) continue;

      let score = 0;
      const className = (el.getAttribute('class') || '').toLowerCase();
      const id = (el.getAttribute('id') || '').toLowerCase();

      // 检查是否包含负面关键词
      const hasNegative = CONTAINER_KEYWORDS.NEGATIVE.some(
        (keyword) => className.includes(keyword) || id.includes(keyword)
      );
      if (hasNegative) continue;

      // 检查是否包含正面关键词
      const hasPositive = CONTAINER_KEYWORDS.POSITIVE.some(
        (keyword) => className.includes(keyword) || id.includes(keyword)
      );
      if (hasPositive) score += 20;

      // 统计标题数量
      const headingCount = el.querySelectorAll('h1, h2, h3').length;
      score += headingCount * 5;
      const roleHeadingCount = el.querySelectorAll(OutlineAnalyzer.ROLE_HEADING_SELECTOR).length;
      score += roleHeadingCount * 4;

      // 统计段落数量
      const paragraphCount = el.querySelectorAll('p').length;
      score += paragraphCount;

      // 统计文本长度
      const textLength = (el.textContent || '').length;
      score += Math.min(textLength / 100, 50);

      if (this.isRedditPage()) {
        const postCount = el.querySelectorAll('shreddit-post').length;
        const titleSlotCount = el.querySelectorAll('[slot="title"]').length;
        score += postCount * 20;
        score += titleSlotCount * 8;

        const marker = `${className} ${id}`;
        if (/(feed|listing|profile|main|content|post)/.test(marker)) {
          score += 40;
        }
        if (/(comment|comments|discussion|sidebar|right-rail|recommend)/.test(marker)) {
          score -= 120;
        }
      }

      // 过滤太小或隐藏的元素
      const rect = el.getBoundingClientRect();
      if (rect.width < 300 || rect.height < 200) continue;
      if (!isElementVisible(el)) continue;

      if (score > 10) {
        candidates.push({ element: el, score, selector });
      }
    }

    // 按分数排序
    return candidates.sort((a, b) => b.score - a.score).slice(0, 5);
  }

  /**
   * 获取元素选择器
   */
  private getElementSelector(el: Element): string {
    if (el.id) return `#${el.id}`;
    if (el.className && typeof el.className === 'string') {
      return `${el.tagName.toLowerCase()}.${el.className.split(' ')[0]}`;
    }
    return el.tagName.toLowerCase();
  }

  /**
   * 获取页面标题
   */
  private getPageTitle(): string {
    const searchRoots = this.container
      ? [this.container, ...this.collectSearchRoots()]
      : this.collectSearchRoots();
    const redditTitle = this.findFirstVisibleElement(
      OutlineAnalyzer.REDDIT_THREAD_TITLE_SELECTORS,
      searchRoots
    );
    if (redditTitle) {
      return getElementText(redditTitle);
    }

    const h1 = this.findFirstVisibleElement(['h1'], searchRoots);
    if (h1) {
      return getElementText(h1);
    }

    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) {
      return ogTitle.getAttribute('content') || '';
    }

    return document.title || getMessage('contentOutlineTitle', undefined, 'Outline');
  }

  /**
   * 提取标题节点
   */
  private extractHeadings(): {
    items: OutlineItem[];
    source: OutlineAnalysisResult['source'];
    adaptedBy?: string;
    diagnostics: string[];
  } {
    const roots = this.collectHeadingRoots();
    const selectors = HEADING_LEVELS.map((l) => `h${l}`).join(',');
    const nativeHeadings = this.extractItemsFromSelector(roots, selectors, (el) => {
      const level = parseInt(el.tagName.toLowerCase().replace('h', ''), 10);
      return Number.isFinite(level) ? level : null;
    });
    const roleHeadings = this.extractItemsFromSelector(
      roots,
      OutlineAnalyzer.ROLE_HEADING_SELECTOR,
      (el) => {
        const rawLevel = parseInt(el.getAttribute('aria-level') || '', 10);
        return Number.isFinite(rawLevel) ? rawLevel : null;
      }
    );

    const candidates: Array<{
      items: OutlineItem[];
      source: OutlineAnalysisResult['source'];
      adaptedBy?: string;
    }> = [];

    candidates.push({ items: nativeHeadings, source: 'native-headings' });
    candidates.push({ items: roleHeadings, source: 'role-heading' });

    if (this.isRedditPage()) {
      const redditHeadings = this.extractRedditHeadings();
      candidates.push({
        items: redditHeadings,
        source: 'heuristic',
        adaptedBy: 'reddit',
      });
    }

    const chosen = this.selectBestHeadingCandidate(candidates);
    const geminiHeadings = this.isGeminiConversationPage()
      ? this.extractGeminiHeadings()
      : [];
    const items =
      this.isGeminiConversationPage() && geminiHeadings.length > 0
        ? this.mergeGeminiRoleHeadings(chosen.items, geminiHeadings)
        : chosen.items;
    const diagnostics = this.buildDiagnostics(candidates, chosen);
    if (this.isGeminiConversationPage() && geminiHeadings.length > 0) {
      diagnostics.push(`gemini-roles=${geminiHeadings.length}`);
    }

    return {
      ...chosen,
      items,
      adaptedBy:
        this.isGeminiConversationPage() && geminiHeadings.length > 0
          ? 'gemini'
          : chosen.adaptedBy,
      diagnostics,
    };
  }

  /**
   * 过滤噪音节点
   */
  private filterNoise(headings: OutlineItem[]): OutlineItem[] {
    const noisePatterns = [
      '返回',
      '上一页',
      '下一页',
      '更多',
      '评论',
      '相关文章',
      '推荐阅读',
      '广告',
      'copyright',
      '©',
      '登录',
      '注册',
    ];

    return headings.filter((item) => {
      // 过滤空文本
      if (!item.text || item.text.trim().length === 0) return false;

      // 过滤噪音模式
      const lowerText = item.text.toLowerCase();
      if (noisePatterns.some((p) => lowerText.includes(p.toLowerCase()))) {
        return false;
      }

      // 过滤过短的文本
      if (item.text.length < 2) return false;

      return true;
    });
  }

  /**
   * 规范化标题层级
   */
  private normalizeLevels(headings: OutlineItem[]): OutlineItem[] {
    if (headings.length === 0) return [];

    // 找出最小层级
    let minLevel = Math.min(...headings.map((h) => h.level));

    // 如果最小层级大于1，调整为1
    if (minLevel > 1) {
      minLevel = 1;
    }

    return headings.map((item) => {
      // 计算相对层级
      let relativeLevel = item.level - minLevel + 1;

      // 限制最大层级
      if (relativeLevel > MAX_OUTLINE_LEVEL) {
        relativeLevel = MAX_OUTLINE_LEVEL;
      }

      if (this.shouldForceChatGptRoleLabelToTopLevel(item.text)) {
        relativeLevel = 1;
      }

      if (this.shouldForceGeminiRoleLabelToTopLevel(item.text)) {
        relativeLevel = 1;
      }

      return {
        ...item,
        level: relativeLevel,
      };
    });
  }

  /**
   * 生成锚点ID
   */
  private generateAnchors(): void {
    const usedIds = new Set<string>();
    document.querySelectorAll('[id]').forEach((node) => {
      if (node instanceof HTMLElement && node.id) {
        usedIds.add(node.id);
      }
    });

    this.headings.forEach((item) => {
      // 尝试使用已有的 id
      const element = item.element || this.getElementByPath(item.elementPath || '');
      const existingId = element?.id;

      // Existing IDs are already reserved in usedIds; reuse only this element's ID.
      if (existingId && document.getElementById(existingId) === element) {
        item.anchorId = existingId;
        usedIds.add(existingId);
        return;
      }

      const baseSlug = generateSlug(item.text) || 'heading';
      const stableHash = hashString(
        [item.text, item.level, item.elementPath || ''].join('::')
      );
      const idBase = `${GENERATED_ANCHOR_PREFIX}-${baseSlug}-${stableHash}`;

      // 确保在整个文档里唯一，不和旧节点或原生 id 冲突
      let finalId = idBase;
      let counter = 1;
      while (usedIds.has(finalId)) {
        finalId = `${idBase}-${counter}`;
        counter++;
      }

      item.anchorId = finalId;
      usedIds.add(finalId);

      // 为元素添加可清理的临时 id
      if (element instanceof HTMLElement && !element.id) {
        element.id = finalId;
        element.setAttribute(GENERATED_ANCHOR_ATTR, 'true');
      }
    });
  }

  private clearGeneratedAnchors(): void {
    document.querySelectorAll(`[${GENERATED_ANCHOR_ATTR}="true"]`).forEach((node) => {
      if (!(node instanceof HTMLElement)) {
        return;
      }

      if (node.id.startsWith(GENERATED_ANCHOR_PREFIX)) {
        node.removeAttribute('id');
      }
      node.removeAttribute(GENERATED_ANCHOR_ATTR);
    });
  }

  /**
   * 根据路径获取元素
   */
  private getElementByPath(path: string): Element | null {
    if (!path) return null;
    try {
      return document.querySelector(path);
    } catch {
      return null;
    }
  }

  /**
   * 获取标题项
   */
  getHeadings(): OutlineItem[] {
    return this.headings;
  }

  /**
   * 获取页面标题
   */
  getPageTitleResult(): string {
    return this.pageTitle;
  }

  /**
   * 获取内容容器
   */
  getContainer(): Element | null {
    return this.container;
  }

  /**
   * 获取当前滚动容器
   */
  getScrollContainer(): HTMLElement | null {
    return this.scrollContainer;
  }

  private isRedditPage(): boolean {
    return /(^|\.)reddit\.com$/i.test(window.location.hostname);
  }

  private isGitHubPage(): boolean {
    return /(^|\.)github\.com$/i.test(window.location.hostname);
  }

  private isChatGptConversationPage(): boolean {
    if (!/(^|\.)chatgpt\.com$/i.test(window.location.hostname) &&
        !/(^|\.)chat\.openai\.com$/i.test(window.location.hostname)) {
      return false;
    }

    return (
      window.location.pathname.startsWith('/c/') ||
      window.location.pathname.startsWith('/share/')
    );
  }

  private isGeminiConversationPage(): boolean {
    return /(^|\.)gemini\.google\.com$/i.test(window.location.hostname)
      && (
        window.location.pathname.startsWith('/app/') ||
        window.location.pathname.startsWith('/gem/')
      );
  }

  private shouldForceChatGptRoleLabelToTopLevel(text: string): boolean {
    if (!this.isChatGptConversationPage()) {
      return false;
    }

    const normalized = text.trim();
    return OutlineAnalyzer.CHATGPT_ROLE_LABELS.some((pattern) => pattern.test(normalized));
  }

  private shouldForceGeminiRoleLabelToTopLevel(text: string): boolean {
    if (!this.isGeminiConversationPage()) {
      return false;
    }

    return this.matchGeminiDisplayRole(text) !== null;
  }

  private isRedditThreadPage(): boolean {
    return this.isRedditPage() && window.location.pathname.includes('/comments/');
  }

  private collectHeadingRoots(): Array<Element | ShadowRoot> {
    if (this.container && this.container !== document.body) {
      return this.collectScopedRoots(this.container);
    }

    const roots: Array<Element | ShadowRoot> = [];
    const searchRoots = this.collectSearchRoots();

    if (this.container) {
      roots.push(this.container);
    }

    for (const selector of OutlineAnalyzer.PRIORITY_CONTENT_SELECTORS) {
      for (const root of searchRoots) {
        const el = root.querySelector(selector);
        if (el && !roots.includes(el)) {
          roots.push(el);
        }
      }
    }

    if (!roots.includes(document.body)) {
      roots.push(document.body);
    }

    return roots;
  }

  private extractItemsFromSelector(
    roots: Array<Element | ShadowRoot>,
    selector: string,
    levelResolver: (el: Element) => number | null
  ): OutlineItem[] {
    const items: OutlineItem[] = [];
    const seen = new Set<Element>();

    roots.forEach((root) => {
      const elements = Array.from(root.querySelectorAll(selector));
      elements.forEach((el) => {
        if (seen.has(el) || !isElementVisible(el)) return;

        seen.add(el);
        const text = getElementText(el);
        if (!text || text.length < 2) return;

        const level = levelResolver(el);
        if (!level) return;

        items.push(this.createOutlineItem(el, text, level, items.length));
      });
    });

    return items;
  }

  private extractRedditHeadings(): OutlineItem[] {
    const items: OutlineItem[] = [];
    const seen = new Set<Element>();
    const searchRoots = this.collectSearchRoots();

    if (this.isRedditThreadPage()) {
      const threadTitle = this.findFirstVisibleElement(
        OutlineAnalyzer.REDDIT_THREAD_TITLE_SELECTORS,
        searchRoots
      );
      if (threadTitle) {
        const text = getElementText(threadTitle);
        if (text) {
          items.push(this.createOutlineItem(threadTitle, text, 1, items.length));
        }
      }

      const threadBodyRoots = this.collectRedditThreadBodyRoots(searchRoots);
      const nestedNative = this.extractItemsFromSelector(
        threadBodyRoots,
        HEADING_LEVELS.map((l) => `h${l}`).join(','),
        (el) => {
          const level = parseInt(el.tagName.toLowerCase().replace('h', ''), 10);
          return Number.isFinite(level) ? level : null;
        }
      );
      const nestedRole = this.extractItemsFromSelector(
        threadBodyRoots,
        OutlineAnalyzer.ROLE_HEADING_SELECTOR,
        (el) => {
          const rawLevel = parseInt(el.getAttribute('aria-level') || '', 10);
          return Number.isFinite(rawLevel) ? rawLevel : null;
        }
      );

      [...nestedNative, ...nestedRole].forEach((item) => {
        if (!item.element || seen.has(item.element)) return;
        seen.add(item.element);
        items.push({
          ...item,
          index: items.length,
          id: `heading-${items.length}`,
        });
      });

      return items;
    }

    for (const selector of OutlineAnalyzer.REDDIT_FEED_TITLE_SELECTORS) {
      for (const root of searchRoots) {
        const elements = Array.from(root.querySelectorAll(selector));
        for (const el of elements) {
          if (seen.has(el) || !isElementVisible(el)) continue;
          if (el.closest('shreddit-comment')) continue;

          const text = getElementText(el);
          if (!text || text.length < 6) continue;

          seen.add(el);
          items.push(this.createOutlineItem(el, text, 1, items.length));
        }
      }
    }

    return items;
  }

  private extractGeminiHeadings(): OutlineItem[] {
    type GeminiMarkerRole = 'user' | 'assistant';
    type GeminiMarker = {
      element: HTMLElement;
      role: GeminiMarkerRole;
      text: string;
    };

    const normalizeText = (value: string | null | undefined): string =>
      (value || '').replace(/\s+/g, ' ').trim();

    const matchRole = (text: string): GeminiMarkerRole | null => {
      if (/^you said:?$/i.test(text) || /^你说:?$/i.test(text)) {
        return 'user';
      }
      if (this.isGeminiAssistantRoleLabel(text)) {
        return 'assistant';
      }
      return null;
    };

    const scope = document.querySelector('main') || document.body;
    const rawMarkers = Array.from(
      scope.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, p, span, div, strong, section')
    )
      .map((element) => {
        const text = normalizeText(element.textContent);
        const role = matchRole(text);
        if (!role) {
          return null;
        }
        if (!isElementVisible(element) || element.closest('nav, aside, footer')) {
          return null;
        }
        return { element, role, text };
      })
      .filter((marker): marker is GeminiMarker => !!marker);

    const deduped = rawMarkers.filter((candidate) => {
      return !rawMarkers.some(
        (other) =>
          other !== candidate &&
          other.role === candidate.role &&
          candidate.element.contains(other.element) &&
          other.text === candidate.text
      );
    });

    deduped.sort((left, right) => {
      if (left.element === right.element) {
        return 0;
      }
      return left.element.compareDocumentPosition(right.element) & Node.DOCUMENT_POSITION_FOLLOWING
        ? -1
        : 1;
    });

    return deduped.map((marker, index) =>
      this.createOutlineItem(
        marker.element,
        OutlineAnalyzer.GEMINI_ROLE_DISPLAY_LABELS[marker.role],
        1,
        index
      )
    );
  }

  private mergeGeminiRoleHeadings(
    baseItems: OutlineItem[],
    geminiRoleItems: OutlineItem[]
  ): OutlineItem[] {
    const normalisedBaseItems = baseItems.map((item) => {
      const role = this.matchGeminiDisplayRole(item.text);
      if (!role) {
        return { ...item };
      }

      return {
        ...item,
        text: OutlineAnalyzer.GEMINI_ROLE_DISPLAY_LABELS[role],
        level: 1,
      };
    });

    const merged: OutlineItem[] = [...normalisedBaseItems];

    geminiRoleItems.forEach((roleItem) => {
      const alreadyExists = normalisedBaseItems.some((item) => {
        if (item.element && roleItem.element) {
          return item.element === roleItem.element;
        }
        return !!item.elementPath && item.elementPath === roleItem.elementPath;
      });

      if (!alreadyExists) {
        merged.push({ ...roleItem });
      }
    });

    merged.sort((left, right) => this.compareOutlineItemsByDomOrder(left, right));

    const collapsed = this.collapseAdjacentGeminiRoleHeadings(merged);

    return collapsed.map((item, index) => ({
      ...item,
      id: `heading-${index}`,
      index,
    }));
  }

  private collapseAdjacentGeminiRoleHeadings(items: OutlineItem[]): OutlineItem[] {
    const collapsed: OutlineItem[] = [];

    items.forEach((item) => {
      const role = this.matchGeminiDisplayRole(item.text);
      const previous = collapsed[collapsed.length - 1];
      const previousRole = previous ? this.matchGeminiDisplayRole(previous.text) : null;

      // Custom Gem pages can surface more than one short assistant/user label
      // for the same turn. Once items are in DOM order, only keep the later
      // adjacent role marker so the outline points at the actual conversation
      // turn instead of an earlier metadata label.
      if (role && previous && previousRole === role) {
        collapsed[collapsed.length - 1] = { ...item };
        return;
      }

      collapsed.push({ ...item });
    });

    return collapsed;
  }

  private matchGeminiDisplayRole(
    text: string
  ): 'user' | 'assistant' | null {
    const normalized = text.trim();
    if (/^you said:?$/i.test(normalized) || /^你说:?$/i.test(normalized)) {
      return 'user';
    }
    if (this.isGeminiAssistantRoleLabel(normalized)) {
      return 'assistant';
    }
    return null;
  }

  private isGeminiAssistantRoleLabel(text: string): boolean {
    const normalized = text.trim().replace(/[：:]$/, '');

    if (/^gemini said$/i.test(normalized) || /^gemini\s*说$/i.test(normalized)) {
      return true;
    }

    // Support custom Gem labels such as "升维口令说" on /gem/* pages while
    // avoiding broader false positives in normal content.
    if (!window.location.pathname.startsWith('/gem/')) {
      return false;
    }

    if (normalized.length === 0 || normalized.length > 24) {
      return false;
    }

    if (/^你说$/i.test(normalized) || /^you said$/i.test(normalized)) {
      return false;
    }

    if (/^(与 Gemini 对话|Chat with Gemini|对话)$/i.test(normalized)) {
      return false;
    }

    if (/^[^\s]{1,20}说$/u.test(normalized)) {
      return true;
    }

    if (/^[A-Za-z0-9 ._-]{1,24}\s+said$/i.test(normalized)) {
      return true;
    }

    return false;
  }

  private compareOutlineItemsByDomOrder(
    left: OutlineItem,
    right: OutlineItem
  ): number {
    const leftElement = left.element || this.getElementByPath(left.elementPath || '');
    const rightElement = right.element || this.getElementByPath(right.elementPath || '');

    if (leftElement && rightElement) {
      if (leftElement === rightElement) {
        return 0;
      }

      const relation = leftElement.compareDocumentPosition(rightElement);
      if (relation & Node.DOCUMENT_POSITION_FOLLOWING) {
        return -1;
      }
      if (relation & Node.DOCUMENT_POSITION_PRECEDING) {
        return 1;
      }
    }

    return left.index - right.index;
  }

  private selectBestHeadingCandidate(
    candidates: Array<{
      items: OutlineItem[];
      source: OutlineAnalysisResult['source'];
      adaptedBy?: string;
    }>
  ): {
    items: OutlineItem[];
    source: OutlineAnalysisResult['source'];
    adaptedBy?: string;
  } {
    const nonEmpty = candidates.filter((candidate) => candidate.items.length > 0);
    if (nonEmpty.length === 0) {
      return { items: [], source: 'native-headings' };
    }

    if (this.isRedditPage()) {
      const redditCandidate = candidates.find((candidate) => candidate.adaptedBy === 'reddit');
      const nativeCandidate = candidates.find((candidate) => candidate.source === 'native-headings');
      const roleCandidate = candidates.find((candidate) => candidate.source === 'role-heading');

      if (this.isRedditThreadPage()) {
        if ((nativeCandidate?.items.length || 0) >= 2) {
          return nativeCandidate!;
        }
        if ((roleCandidate?.items.length || 0) >= 2) {
          return roleCandidate!;
        }
        if ((redditCandidate?.items.length || 0) >= 1) {
          return redditCandidate!;
        }
      } else {
        if ((redditCandidate?.items.length || 0) >= 2) {
          return redditCandidate!;
        }
        if ((nativeCandidate?.items.length || 0) >= 2) {
          return nativeCandidate!;
        }
        if ((roleCandidate?.items.length || 0) >= 2) {
          return roleCandidate!;
        }
      }
    }

    return nonEmpty.sort((left, right) => this.scoreHeadingCandidate(right) - this.scoreHeadingCandidate(left))[0];
  }

  private scoreHeadingCandidate(candidate: {
    items: OutlineItem[];
    source: OutlineAnalysisResult['source'];
    adaptedBy?: string;
  }): number {
    let score = candidate.items.length * 100;
    score += new Set(candidate.items.map((item) => item.level)).size * 20;
    score += candidate.items.reduce((sum, item) => sum + Math.min(item.text.length, 80), 0) / 10;

    if (candidate.source === 'native-headings') score += 25;
    if (candidate.source === 'role-heading') score += 10;
    if (candidate.adaptedBy === 'reddit' && candidate.items.length >= 2) score += 35;

    return score;
  }

  private buildDiagnostics(
    candidates: Array<{
      items: OutlineItem[];
      source: OutlineAnalysisResult['source'];
      adaptedBy?: string;
    }>,
    chosen: {
      items: OutlineItem[];
      source: OutlineAnalysisResult['source'];
      adaptedBy?: string;
    }
  ): string[] {
    return candidates.map((candidate) => {
      const label = candidate.adaptedBy ? `${candidate.source}:${candidate.adaptedBy}` : candidate.source;
      const chosenFlag =
        candidate.source === chosen.source && candidate.adaptedBy === chosen.adaptedBy ? ' selected' : '';
      return `${label}=${candidate.items.length}${chosenFlag}`;
    });
  }

  private createOutlineItem(
    el: Element,
    text: string,
    level: number,
    index: number
  ): OutlineItem {
    return {
      id: `heading-${index}`,
      text: text.substring(0, 100),
      level,
      anchorId: '',
      index,
      elementPath: getElementPath(el),
      element: el,
    };
  }

  private findFirstVisibleElement(
    selectors: string[],
    roots: ParentNode | ParentNode[] = document
  ): Element | null {
    const searchRoots = Array.isArray(roots) ? roots : [roots];
    for (const selector of selectors) {
      for (const root of searchRoots) {
        const el = root.querySelector(selector);
        if (el && isElementVisible(el)) {
          return el;
        }
      }
    }

    return null;
  }

  private collectSearchRoots(): Array<Document | ShadowRoot> {
    const roots: Array<Document | ShadowRoot> = [document];
    const queue: Array<Document | ShadowRoot> = [document];
    const seen = new Set<Node>([document]);

    while (queue.length > 0) {
      const root = queue.shift();
      if (!root) break;

      const elements = Array.from(root.querySelectorAll('*'));
      for (const element of elements) {
        const shadowRoot = (element as HTMLElement).shadowRoot;
        if (shadowRoot && !seen.has(shadowRoot)) {
          seen.add(shadowRoot);
          roots.push(shadowRoot);
          queue.push(shadowRoot);
        }
      }
    }

    return roots;
  }

  private collectScopedRoots(container: Element): Array<Element | ShadowRoot> {
    const roots: Array<Element | ShadowRoot> = [container];
    const queue: Array<Element | ShadowRoot> = [container];
    const seen = new Set<Node>([container]);

    while (queue.length > 0) {
      const root = queue.shift();
      if (!root) break;

      const elements = Array.from(root.querySelectorAll('*'));
      for (const element of elements) {
        const shadowRoot = (element as HTMLElement).shadowRoot;
        if (shadowRoot && !seen.has(shadowRoot)) {
          seen.add(shadowRoot);
          roots.push(shadowRoot);
          queue.push(shadowRoot);
        }
      }
    }

    return roots;
  }

  private collectRedditThreadBodyRoots(
    searchRoots: Array<Document | ShadowRoot>
  ): Element[] {
    const roots: Element[] = [];
    const selectors = [
      '[data-testid="post-body"]',
      '[data-click-id="text"]',
      '[slot="text-body"]',
      '[slot="body"]',
      '[class*="RichTextJSON-root"]',
      '[class*="md"]',
      '[class*="text-body"]',
      'faceplate-richtext',
      'shreddit-post',
      'article',
      '[role="article"]',
    ];

    for (const selector of selectors) {
      for (const root of searchRoots) {
        const elements = Array.from(root.querySelectorAll(selector));
        for (const element of elements) {
          if (!roots.includes(element) && isElementVisible(element)) {
            roots.push(element);
          }
        }
      }
    }

    if (this.container && !roots.includes(this.container)) {
      roots.unshift(this.container);
    }

    return roots;
  }
}
