import { SCROLL_CONFIG } from '../../shared/constants';
import type { OutlineItem, OutlineAnalysisResult } from '../../shared/types';
import { findScrollContainer } from '../../shared/dom';
import { logger } from '../../shared/log';

/**
 * 滚动跟踪器
 * 使用 IntersectionObserver 跟踪当前可见章节
 */
export class ScrollTracker {
  private items: OutlineItem[] = [];
  private currentIndex = -1;
  private observer: IntersectionObserver | null = null;
  private onHighlight?: (item: OutlineItem | null) => void;
  private scrollRoot: HTMLElement | null = null;

  constructor(onHighlight?: (item: OutlineItem | null) => void) {
    this.onHighlight = onHighlight;
  }

  /**
   * 初始化跟踪器
   */
  init(items: OutlineItem[], analysis?: Pick<OutlineAnalysisResult, 'scrollContainerType' | 'scrollContainerSelector'>): void {
    this.items = items;
    this.currentIndex = -1;
    this.scrollRoot = this.resolveScrollRoot(analysis);

    // 清理旧的观察器
    this.destroy();

    // 创建新的观察器
    this.createObserver();
  }

  /**
   * 创建 IntersectionObserver
   */
  private createObserver(): void {
    const options: IntersectionObserverInit = {
      root: this.scrollRoot,
      rootMargin: `-${SCROLL_CONFIG.TOP_OFFSET}px 0px -50% 0px`,
      threshold: 0,
    };

    this.observer = new IntersectionObserver(
      (entries) => {
        this.handleIntersection(entries);
      },
      options
    );

    // 观察所有标题元素
    this.items.forEach((item) => {
      const element = this.getElementByAnchor(item.anchorId);
      if (element) {
        this.observer?.observe(element);
      }
    });
  }

  /**
   * 处理交叉观察回调
   */
  private handleIntersection(entries: IntersectionObserverEntry[]): void {
    // 找出所有可见的标题
    const visibleItems: { item: OutlineItem; ratio: number }[] = [];

    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        const anchorId = entry.target.id;
        const item = this.items.find((i) => i.anchorId === anchorId);
        if (item) {
          visibleItems.push({
            item,
            ratio: entry.intersectionRatio,
          });
        }
      }
    });

    if (visibleItems.length === 0) {
      // 没有可见标题，保持当前高亮或使用最后一个
      if (this.currentIndex === -1 && this.items.length > 0) {
        this.setCurrentItem(this.items[0]);
      }
      return;
    }

    // 选择最接近顶部的可见标题
    visibleItems.sort((a, b) => a.item.index - b.item.index);
    const topItem = visibleItems[0];

    this.setCurrentItem(topItem.item);
  }

  /**
   * 设置当前高亮项
   */
  private setCurrentItem(item: OutlineItem): void {
    if (item.index === this.currentIndex) return;

    this.currentIndex = item.index;
    this.onHighlight?.(item);
  }

  /**
   * 根据锚点ID获取元素
   */
  private getElementByAnchor(anchorId: string): Element | null {
    return document.getElementById(anchorId);
  }

  /**
   * 滚动到指定锚点
   */
  scrollToAnchor(anchorId: string, smooth = true): void {
    const element = this.getElementByAnchor(anchorId);
    if (!element) {
      logger.warn(`Element not found for anchor: ${anchorId}`);
      return;
    }

    // 计算滚动位置
    const behavior: ScrollBehavior = smooth ? 'smooth' : 'auto';
    const runtimeScrollRoot = findScrollContainer(element);

    if (runtimeScrollRoot) {
      this.scrollRoot = runtimeScrollRoot;
    }

    if (this.scrollRoot) {
      const elementRect = element.getBoundingClientRect();
      const rootRect = this.scrollRoot.getBoundingClientRect();
      const targetY =
        this.scrollRoot.scrollTop + (elementRect.top - rootRect.top) - SCROLL_CONFIG.TOP_OFFSET;

      this.scrollRoot.scrollTo({
        top: Math.max(0, targetY),
        behavior,
      });
      return;
    }

    const rect = element.getBoundingClientRect();
    const scrollTop = window.scrollY || document.documentElement.scrollTop;
    const targetY = rect.top + scrollTop - SCROLL_CONFIG.TOP_OFFSET;

    window.scrollTo({
      top: targetY,
      behavior,
    });
  }

  /**
   * 销毁观察器
   */
  destroy(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    this.currentIndex = -1;
  }

  /**
   * 获取当前高亮索引
   */
  getCurrentIndex(): number {
    return this.currentIndex;
  }

  /**
   * 手动设置当前高亮（用于初始状态）
   */
  updateCurrentPosition(): void {
    // 手动检测当前位置
    let closestItem: OutlineItem | null = null;
    let closestDistance = Infinity;

    for (const item of this.items) {
      const element = this.getElementByAnchor(item.anchorId);
      if (!element) continue;

      const rect = element.getBoundingClientRect();
      const rootTop = this.scrollRoot?.getBoundingClientRect().top ?? 0;
      const targetTop = this.scrollRoot ? rootTop + SCROLL_CONFIG.TOP_OFFSET : SCROLL_CONFIG.TOP_OFFSET;
      const distance = Math.abs(rect.top - targetTop);
      const visibleBottom = this.scrollRoot?.getBoundingClientRect().bottom ?? window.innerHeight;

      if (distance < closestDistance && rect.top <= visibleBottom) {
        closestDistance = distance;
        closestItem = item;
      }
    }

    if (closestItem) {
      this.setCurrentItem(closestItem);
    }
  }

  private resolveScrollRoot(
    analysis?: Pick<OutlineAnalysisResult, 'scrollContainerType' | 'scrollContainerSelector'>
  ): HTMLElement | null {
    if (!analysis || analysis.scrollContainerType !== 'element' || !analysis.scrollContainerSelector) {
      return null;
    }

    try {
      const el = document.querySelector(analysis.scrollContainerSelector);
      return el instanceof HTMLElement ? el : null;
    } catch {
      return null;
    }
  }
}
