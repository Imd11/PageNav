import { SCROLL_CONFIG } from '../../shared/constants';
import type { OutlineItem, OutlineAnalysisResult } from '../../shared/types';
import { findScrollContainer } from '../../shared/dom';
import { logger } from '../../shared/log';

/**
 * 滚动跟踪器
 * 根据可视区域中的标题位置跟踪当前章节
 */
export class ScrollTracker {
  private static readonly NAVIGATION_ACTIVE_MARGIN = 16;
  private items: OutlineItem[] = [];
  private currentIndex = -1;
  private onHighlight?: (item: OutlineItem | null) => void;
  private scrollRoot: HTMLElement | null = null;
  private scrollListenerTargets: Array<HTMLElement | Window> = [];
  private scrollHandler: (() => void) | null = null;
  private resizeHandler: (() => void) | null = null;
  private wheelHandler: ((event: WheelEvent) => void) | null = null;
  private touchMoveHandler: (() => void) | null = null;
  private keydownHandler: ((event: KeyboardEvent) => void) | null = null;
  private pointerDownHandler: (() => void) | null = null;
  private frameId: number | null = null;
  private navigationLockAnchorId: string | null = null;
  private navigationLockMaxTimer: number | null = null;
  private navigationLockFrameId: number | null = null;
  private selectedAnchorId: string | null = null;
  private inputListenerTargets: Array<HTMLElement | Window> = [];

  constructor(onHighlight?: (item: OutlineItem | null) => void) {
    this.onHighlight = onHighlight;
  }

  /**
   * 初始化跟踪器
   */
  init(items: OutlineItem[], analysis?: Pick<OutlineAnalysisResult, 'scrollContainerType' | 'scrollContainerSelector'>): void {
    this.destroy();
    this.items = items;
    this.currentIndex = -1;
    this.scrollRoot = this.resolveScrollRoot(analysis);

    this.bindPositionTracking();
    this.updateCurrentPosition();
  }

  /**
   * 绑定滚动与尺寸变化监听
   */
  private bindPositionTracking(): void {
    this.scrollHandler = () => {
      if (this.navigationLockAnchorId) {
        if (this.isNavigationTargetCurrent(this.navigationLockAnchorId)) {
          this.releaseNavigationLock();
        }
        return;
      }
      if (this.selectedAnchorId) {
        return;
      }
      this.schedulePositionUpdate();
    };
    this.resizeHandler = () => {
      if (this.selectedAnchorId) {
        return;
      }
      this.schedulePositionUpdate();
    };
    this.wheelHandler = (event) => {
      if (Math.abs(event.deltaY) > 0 || Math.abs(event.deltaX) > 0) {
        this.endNavigationSelection();
      }
    };
    this.touchMoveHandler = () => {
      this.endNavigationSelection();
    };
    this.keydownHandler = (event) => {
      if (
        [
          'ArrowDown',
          'ArrowUp',
          'PageDown',
          'PageUp',
          'Home',
          'End',
          'Space',
        ].includes(event.code) ||
        event.key === ' '
      ) {
        this.endNavigationSelection();
      }
    };
    this.pointerDownHandler = () => {
      this.endNavigationSelection();
    };

    this.updateScrollListenerTargets();
    window.addEventListener('resize', this.resizeHandler, { passive: true });
    window.addEventListener('keydown', this.keydownHandler, { passive: true });
    document.addEventListener('pointerdown', this.pointerDownHandler, { passive: true });
  }

  private schedulePositionUpdate(): void {
    if (this.frameId !== null) {
      return;
    }

    this.frameId = window.requestAnimationFrame(() => {
      this.frameId = null;
      this.updateCurrentPosition();
    });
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
    this.startNavigationSelection(anchorId);
    if (smooth) {
      this.lockNavigation(anchorId);
    } else {
      this.releaseNavigationLock();
    }
    const runtimeScrollRoot = findScrollContainer(element);

    if (runtimeScrollRoot && runtimeScrollRoot !== this.scrollRoot) {
      this.scrollRoot = runtimeScrollRoot;
      this.updateScrollListenerTargets();
    }

    if (this.scrollRoot) {
      const elementRect = element.getBoundingClientRect();
      const rootRect = this.scrollRoot.getBoundingClientRect();
      const targetY =
        this.scrollRoot.scrollTop +
        (elementRect.top - rootRect.top) -
        this.getNavigationScrollOffset();

      this.scrollRoot.scrollTo({
        top: Math.max(0, targetY),
        behavior,
      });
      return;
    }

    const rect = element.getBoundingClientRect();
    const scrollTop = window.scrollY || document.documentElement.scrollTop;
    const targetY = rect.top + scrollTop - this.getNavigationScrollOffset();

    window.scrollTo({
      top: targetY,
      behavior,
    });
  }

  /**
   * 销毁跟踪器
   */
  destroy(): void {
    if (this.scrollHandler) {
      this.scrollListenerTargets.forEach((target) => {
        target.removeEventListener('scroll', this.scrollHandler as EventListener);
      });
    }
    if (this.resizeHandler) {
      window.removeEventListener('resize', this.resizeHandler);
    }
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler as EventListener);
    }
    if (this.pointerDownHandler) {
      document.removeEventListener('pointerdown', this.pointerDownHandler as EventListener);
    }
    if (this.frameId !== null) {
      window.cancelAnimationFrame(this.frameId);
      this.frameId = null;
    }
    this.clearNavigationLockTimers();

    this.scrollListenerTargets = [];
    this.inputListenerTargets.forEach((target) => {
      if (this.wheelHandler) {
        target.removeEventListener('wheel', this.wheelHandler as EventListener);
      }
      if (this.touchMoveHandler) {
        target.removeEventListener('touchmove', this.touchMoveHandler as EventListener);
      }
    });
    this.inputListenerTargets = [];
    this.scrollHandler = null;
    this.resizeHandler = null;
    this.wheelHandler = null;
    this.touchMoveHandler = null;
    this.keydownHandler = null;
    this.pointerDownHandler = null;
    this.currentIndex = -1;
    this.navigationLockAnchorId = null;
    this.selectedAnchorId = null;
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
    if (this.navigationLockAnchorId) {
      return;
    }

    if (this.selectedAnchorId) {
      const selectedItem = this.items.find((item) => item.anchorId === this.selectedAnchorId);
      if (selectedItem) {
        this.setCurrentItem(selectedItem);
        return;
      }
      this.selectedAnchorId = null;
    }

    const currentItem = this.getCurrentItemAtPosition();
    if (currentItem) {
      this.setCurrentItem(currentItem);
    }
  }

  private updateScrollListenerTargets(): void {
    if (!this.scrollHandler || !this.wheelHandler || !this.touchMoveHandler) {
      return;
    }

    this.scrollListenerTargets.forEach((target) => {
      target.removeEventListener('scroll', this.scrollHandler as EventListener);
    });

    const nextTargets: Array<HTMLElement | Window> = [window];
    if (this.scrollRoot && !nextTargets.includes(this.scrollRoot)) {
      nextTargets.push(this.scrollRoot);
    }

    this.inputListenerTargets.forEach((target) => {
      target.removeEventListener('wheel', this.wheelHandler as EventListener);
      target.removeEventListener('touchmove', this.touchMoveHandler as EventListener);
    });

    this.scrollListenerTargets = nextTargets;
    this.inputListenerTargets = nextTargets;
    this.scrollListenerTargets.forEach((target) => {
      target.addEventListener('scroll', this.scrollHandler as EventListener, { passive: true });
    });
    this.inputListenerTargets.forEach((target) => {
      target.addEventListener('wheel', this.wheelHandler as EventListener, { passive: true });
      target.addEventListener('touchmove', this.touchMoveHandler as EventListener, { passive: true });
    });
  }

  private lockNavigation(anchorId: string): void {
    this.navigationLockAnchorId = anchorId;

    const targetItem = this.items.find((item) => item.anchorId === anchorId);
    if (targetItem) {
      this.setCurrentItem(targetItem);
    }

    this.clearNavigationLockTimers();
    this.watchNavigationTarget();
    this.navigationLockMaxTimer = window.setTimeout(() => {
      this.releaseNavigationLock();
    }, 2200);
  }

  private releaseNavigationLock(): void {
    if (
      !this.navigationLockAnchorId &&
      this.navigationLockFrameId === null &&
      this.navigationLockMaxTimer === null
    ) {
      return;
    }

    this.navigationLockAnchorId = null;
    this.clearNavigationLockTimers();
    if (!this.selectedAnchorId) {
      this.schedulePositionUpdate();
    }
  }

  private clearNavigationLockTimers(): void {
    if (this.navigationLockMaxTimer !== null) {
      window.clearTimeout(this.navigationLockMaxTimer);
      this.navigationLockMaxTimer = null;
    }
    if (this.navigationLockFrameId !== null) {
      window.cancelAnimationFrame(this.navigationLockFrameId);
      this.navigationLockFrameId = null;
    }
  }

  private watchNavigationTarget(): void {
    if (!this.navigationLockAnchorId) {
      return;
    }

    if (this.navigationLockFrameId !== null) {
      window.cancelAnimationFrame(this.navigationLockFrameId);
    }

    const tick = () => {
      if (!this.navigationLockAnchorId) {
        this.navigationLockFrameId = null;
        return;
      }

      if (this.isNavigationTargetCurrent(this.navigationLockAnchorId)) {
        this.releaseNavigationLock();
        return;
      }

      this.navigationLockFrameId = window.requestAnimationFrame(tick);
    };

    this.navigationLockFrameId = window.requestAnimationFrame(tick);
  }

  private getVisibleBounds(): { top: number; bottom: number } {
    if (this.scrollRoot) {
      const rootRect = this.scrollRoot.getBoundingClientRect();
      return {
        top: Math.max(0, rootRect.top),
        bottom: Math.min(window.innerHeight, rootRect.bottom),
      };
    }

    return {
      top: 0,
      bottom: window.innerHeight,
    };
  }

  private getActivationLine(): number {
    const bounds = this.getVisibleBounds();
    return Math.min(bounds.top + SCROLL_CONFIG.TOP_OFFSET, bounds.bottom - 24);
  }

  private getNavigationScrollOffset(): number {
    return SCROLL_CONFIG.TOP_OFFSET + ScrollTracker.NAVIGATION_ACTIVE_MARGIN;
  }

  private startNavigationSelection(anchorId: string): void {
    this.selectedAnchorId = anchorId;
    const targetItem = this.items.find((item) => item.anchorId === anchorId);
    if (targetItem) {
      this.setCurrentItem(targetItem);
    }
  }

  private endNavigationSelection(): void {
    if (!this.selectedAnchorId && !this.navigationLockAnchorId) {
      return;
    }

    this.selectedAnchorId = null;
    this.releaseNavigationLock();
  }

  private getCurrentItemAtPosition(): OutlineItem | null {
    const activationLine = this.getActivationLine();
    let lastPassedItem: OutlineItem | null = null;
    let nextUpcomingItem: OutlineItem | null = null;

    for (const item of this.items) {
      const element = this.getElementByAnchor(item.anchorId);
      if (!element) continue;

      const rect = element.getBoundingClientRect();
      if (rect.top <= activationLine) {
        lastPassedItem = item;
        continue;
      }

      if (!nextUpcomingItem && rect.bottom > activationLine) {
        nextUpcomingItem = item;
      }
    }

    if (lastPassedItem) {
      return lastPassedItem;
    }

    if (nextUpcomingItem) {
      return nextUpcomingItem;
    }

    return this.items.length > 0 ? this.items[this.items.length - 1] : null;
  }

  private isNavigationTargetCurrent(anchorId: string): boolean {
    const currentItem = this.getCurrentItemAtPosition();
    if (!currentItem) {
      return true;
    }

    return currentItem.anchorId === anchorId;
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
