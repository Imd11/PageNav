import type { OutlineItem, OutlineAnalysisResult } from '../../shared/types';
import {
  CONTAINER_KEYWORDS,
  HEADING_LEVELS,
  MAX_OUTLINE_LEVEL,
} from '../../shared/constants';
import {
  findScrollContainer,
  generateSlug,
  isElementVisible,
  getElementText,
  getElementPath,
} from '../../shared/dom';
import { logger } from '../../shared/log';

/**
 * 页面结构分析器
 * 负责识别主内容区域和提取标题节点
 */
export class OutlineAnalyzer {
  private container: Element | null = null;
  private scrollContainer: HTMLElement | null = null;
  private headings: OutlineItem[] = [];
  private pageTitle = '';
  private static readonly PRIORITY_CONTENT_SELECTORS = [
    '#js_content',
    '.rich_media_content',
    '.rich_media_area_primary',
    '.rich_media_area_primary_inner',
    '.rich_media_wrp',
    'main',
    'article',
    '[role="main"]',
  ];

  /**
   * 分析页面结构
   */
  analyze(): OutlineAnalysisResult {
    logger.debug('Starting page analysis...');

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
    const rawHeadings = this.extractHeadings();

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
      source: 'native-headings',
      diagnostics: [],
    };
  }

  /**
   * 查找主内容容器
   */
  private findContentContainer(): Element | null {
    // 1. 优先尝试稳定的正文容器，包含微信文章等常见内容区
    for (const selector of OutlineAnalyzer.PRIORITY_CONTENT_SELECTORS) {
      const el = document.querySelector(selector);
      if (el && this.hasSignificantContent(el)) {
        logger.debug(`Found content container: ${selector}`);
        return el;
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
    const paragraphCount = el.querySelectorAll('p').length;

    return textLength > 500 && (headingCount > 0 || paragraphCount > 3);
  }

  /**
   * 对候选容器进行评分
   */
  private scoreContainers(): { element: Element; score: number; selector: string }[] {
    const candidates: { element: Element; score: number; selector: string }[] = [];

    // 查找所有可能的容器
    const allElements = document.body.querySelectorAll('div, section, main, article');

    for (const el of allElements) {
      const selector = this.getElementSelector(el);
      if (!selector) continue;

      let score = 0;
      const className = el.className.toLowerCase();
      const id = el.id.toLowerCase();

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

      // 统计段落数量
      const paragraphCount = el.querySelectorAll('p').length;
      score += paragraphCount;

      // 统计文本长度
      const textLength = (el.textContent || '').length;
      score += Math.min(textLength / 100, 50);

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
    const h1 = this.container?.querySelector('h1');
    if (h1 && isElementVisible(h1)) {
      return getElementText(h1);
    }

    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) {
      return ogTitle.getAttribute('content') || '';
    }

    return document.title || '目录';
  }

  /**
   * 提取标题节点
   */
  private extractHeadings(): OutlineItem[] {
    const selectors = HEADING_LEVELS.map((l) => `h${l}`).join(',');
    const roots: Element[] = [];

    if (this.container) {
      roots.push(this.container);
    }

    for (const selector of OutlineAnalyzer.PRIORITY_CONTENT_SELECTORS) {
      const el = document.querySelector(selector);
      if (el && !roots.includes(el)) {
        roots.push(el);
      }
    }

    if (!roots.includes(document.body)) {
      roots.push(document.body);
    }

    for (const root of roots) {
      const items: OutlineItem[] = [];
      const headingElements = root.querySelectorAll(selectors);

      headingElements.forEach((el, index) => {
        if (!isElementVisible(el)) return;

        const text = getElementText(el);
        if (!text || text.length < 2) return;

        const tagName = el.tagName.toLowerCase();
        const level = parseInt(tagName.replace('h', ''), 10);

        items.push({
          id: `heading-${index}`,
          text: text.substring(0, 100),
          level,
          anchorId: '',
          index,
          elementPath: getElementPath(el),
        });
      });

      if (items.length > 0) {
        if (root !== this.container) {
          logger.debug(`Fallback heading root used: ${this.getElementSelector(root)}`);
          this.container = root;
        }
        return items;
      }
    }

    return [];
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

    this.headings.forEach((item) => {
      // 尝试使用已有的 id
      const element = this.getElementByPath(item.elementPath || '');
      const existingId = element?.id;

      if (existingId && !usedIds.has(existingId)) {
        item.anchorId = existingId;
        usedIds.add(existingId);
        return;
      }

      // 生成新的 slug
      let slug = generateSlug(item.text);
      if (!slug) {
        slug = `heading-${item.index}`;
      }

      // 确保唯一性
      let finalId = slug;
      let counter = 1;
      while (usedIds.has(finalId)) {
        finalId = `${slug}-${counter}`;
        counter++;
      }

      item.anchorId = finalId;
      usedIds.add(finalId);

      // 为元素添加 id
      if (element && !element.id) {
        element.id = finalId;
      }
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
}
