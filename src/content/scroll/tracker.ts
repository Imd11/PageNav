import { PREFIX, SCROLL_CONFIG } from '../../shared/constants';
import type { OutlineItem, OutlineAnalysisResult } from '../../shared/types';
import { findScrollContainer } from '../../shared/dom';
import { logger } from '../../shared/log';

/**
 * 滚动跟踪器
 * 根据可视区域中的标题位置跟踪当前章节
 */
export class ScrollTracker {
  private static readonly NAVIGATION_ACTIVE_MARGIN = 16;
  private static readonly NAVIGATION_SETTLE_THRESHOLD = 6;
  private static readonly NAVIGATION_CORRECTION_THRESHOLD = 18;
  private static readonly NAVIGATION_STABLE_FRAMES = 2;
  private static readonly NAVIGATION_MOVEMENT_THRESHOLD = 1;
  private static readonly NAVIGATION_MIN_LOCK_MS = 2200;
  private static readonly NAVIGATION_MAX_LOCK_MS = 6500;
  private static readonly NAVIGATION_LOCK_MS_PER_PIXEL = 0.75;
  private static readonly NAVIGATION_BASE_MAX_CORRECTIONS = 2;
  private static readonly NAVIGATION_CORRECTION_SETTLE_MS = 120;
  private items: OutlineItem[] = [];
  private currentIndex = -1;
  private onHighlight?: (item: OutlineItem | null) => void;
  private scrollRoot: HTMLElement | null = null;
  private scrollListenerTargets: Array<HTMLElement | Window> = [];
  private scrollHandler: (() => void) | null = null;
  private resizeHandler: (() => void) | null = null;
  private wheelHandler: ((event: WheelEvent) => void) | null = null;
  private touchMoveHandler: ((event: TouchEvent) => void) | null = null;
  private keydownHandler: ((event: KeyboardEvent) => void) | null = null;
  private pointerDownHandler: ((event: PointerEvent) => void) | null = null;
  private frameId: number | null = null;
  private navigationLockAnchorId: string | null = null;
  private navigationLockMaxTimer: number | null = null;
  private navigationLockFrameId: number | null = null;
  private navigationLastScrollTop: number | null = null;
  private navigationLastTargetOffset: number | null = null;
  private navigationStableFrames = 0;
  private navigationCorrectionAttempts = 0;
  private navigationMaxCorrections = ScrollTracker.NAVIGATION_BASE_MAX_CORRECTIONS;
  private navigationUsesSmooth = false;
  private navigationObservedMovement = false;
  private navigationGeneration = 0;
  private navigationDeadline = 0;
  private navigationTimeoutAt = 0;
  private navigationPageKey = '';
  private navigationInitialRoot: HTMLElement | null = null;
  private navigationSettledSince: number | null = null;
  private navigationCorrection: {
    element: Element;
    root: HTMLElement | null;
    height: number;
    viewport: number;
    target: number;
    error: number;
  } | null = null;
  private isTracking = false;
  private selectionPageKey = '';
  private selectedAnchorId: string | null = null;
  private selectedItemKey:
    | {
        text: string;
        level: number;
        elementPath?: string;
      }
    | null = null;
  private inputListenerTargets: Array<HTMLElement | Window> = [];

  constructor(onHighlight?: (item: OutlineItem | null) => void) {
    this.onHighlight = onHighlight;
  }

  /**
   * 初始化跟踪器
   */
  init(items: OutlineItem[], analysis?: Pick<OutlineAnalysisResult, 'scrollContainerType' | 'scrollContainerSelector'>): void {
    const preservedSelectionAnchorId = this.selectedAnchorId;
    const preservedNavigationLockAnchorId = this.navigationLockAnchorId;
    const preservedSelectedItemKey = this.selectedItemKey;
    const preservedPageKey = this.selectionPageKey;
    const navigation = preservedNavigationLockAnchorId ? {
      deadline: this.navigationDeadline,
      timeoutAt: this.navigationTimeoutAt,
      pageKey: this.navigationPageKey,
      attempts: this.navigationCorrectionAttempts,
      maxCorrections: this.navigationMaxCorrections,
      usesSmooth: this.navigationUsesSmooth,
      observedMovement: this.navigationObservedMovement,
      initialRoot: this.navigationInitialRoot,
      correction: this.navigationCorrection,
    } : null;

    this.destroy();
    this.items = items;
    this.currentIndex = -1;
    this.scrollRoot = this.resolveScrollRoot(analysis);
    this.selectedItemKey = preservedSelectedItemKey;
    this.isTracking = true;

    this.bindPositionTracking();

    if ((preservedPageKey && preservedPageKey !== this.getPageKey()) ||
      (navigation && (navigation.deadline <= performance.now() || navigation.pageKey !== this.getPageKey()))) {
      this.selectedItemKey = null;
      this.updateCurrentPosition();
      return;
    }

    const preservedAnchorId =
      (preservedNavigationLockAnchorId &&
      this.items.some((item) => item.anchorId === preservedNavigationLockAnchorId)
        ? preservedNavigationLockAnchorId
        : null) ||
      (preservedSelectionAnchorId &&
      this.items.some((item) => item.anchorId === preservedSelectionAnchorId)
        ? preservedSelectionAnchorId
        : null);

    if (preservedAnchorId) {
      this.startNavigationSelection(preservedAnchorId);
      if (preservedNavigationLockAnchorId === preservedAnchorId) {
        this.lockNavigation(preservedAnchorId, this.getNavigationDistance(preservedAnchorId), navigation?.usesSmooth);
        if (navigation) {
          this.navigationDeadline = navigation.deadline;
          this.navigationCorrectionAttempts = navigation.attempts;
          this.navigationMaxCorrections = navigation.maxCorrections;
          this.navigationObservedMovement = navigation.observedMovement;
          this.navigationInitialRoot = navigation.initialRoot;
          this.navigationCorrection = navigation.correction;
          this.scheduleNavigationLockTimeout(Math.max(0, navigation.timeoutAt - performance.now()));
        }
      }
      return;
    }

    // A missing in-flight target must not be rebound to another repeated title.
    const preservedSelectionItem = navigation ? null : this.findSelectedItemByKey();
    if (preservedSelectionItem) {
      this.startNavigationSelection(preservedSelectionItem.anchorId);
      return;
    }

    this.updateCurrentPosition();
  }

  /**
   * 绑定滚动与尺寸变化监听
   */
  private bindPositionTracking(): void {
    this.scrollHandler = () => {
      if (this.navigationLockAnchorId) {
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
      if (this.isBodyScrollInput(event) && (Math.abs(event.deltaY) > 0 || Math.abs(event.deltaX) > 0)) {
        this.endNavigationSelection();
      }
    };
    this.touchMoveHandler = (event) => {
      if (this.isBodyScrollInput(event)) this.endNavigationSelection();
    };
    this.keydownHandler = (event) => {
      if (event.defaultPrevented || this.isIndependentInput(event)) return;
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
    this.pointerDownHandler = (event) => {
      if (!this.isIndependentInput(event)) this.endNavigationSelection();
    };

    this.updateScrollListenerTargets();
    window.addEventListener('resize', this.resizeHandler, { passive: true });
    window.addEventListener('keydown', this.keydownHandler, { passive: true });
    document.addEventListener('pointerdown', this.pointerDownHandler, { passive: true });
  }

  private isIndependentInput(event: Event): boolean {
    return event.composedPath().some(target => target instanceof HTMLElement && (
      target.id === `${PREFIX}-container` || target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement || target.isContentEditable
    ));
  }

  private isBodyScrollInput(event: Event): boolean {
    if (this.isIndependentInput(event)) return false;
    if (this.scrollRoot) return event.composedPath().includes(this.scrollRoot);
    // A nested region at its boundary can chain wheel/touch movement into the
    // window. Preserve body takeover outside the panel and editors.
    return true;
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
    if (!this.isTracking) return;
    this.releaseNavigationLock();
    // 计算滚动位置
    const usesSmooth = smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = usesSmooth ? 'smooth' : 'instant';
    this.startNavigationSelection(anchorId);
    if (!this.scrollAnchorIntoView(anchorId, behavior)) {
      this.endNavigationSelection();
      logger.warn(`Element not found for anchor: ${anchorId}`);
      return;
    }
    // Instant requests need landing verification too; aligned targets finish
    // without issuing any further scroll command.
    this.lockNavigation(anchorId, this.getNavigationDistance(anchorId), usesSmooth);
  }

  /**
   * 销毁跟踪器
   */
  destroy(): void {
    this.isTracking = false;
    this.navigationGeneration += 1;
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
    this.navigationLastScrollTop = null;
    this.navigationLastTargetOffset = null;
    this.navigationStableFrames = 0;
    this.navigationCorrectionAttempts = 0;
    this.navigationMaxCorrections = ScrollTracker.NAVIGATION_BASE_MAX_CORRECTIONS;
    this.navigationUsesSmooth = false;
    this.navigationObservedMovement = false;
    this.selectedAnchorId = null;
    this.selectedItemKey = null;
    this.selectionPageKey = '';
    this.navigationCorrection = null;
    this.navigationSettledSince = null;
    this.items = [];
    this.scrollRoot = null;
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
    if (!this.isTracking) return;
    // Runtime rescans can keep the same outline signature across SPA routes,
    // so completed selections also need validation outside init().
    if (this.selectedAnchorId && this.selectionPageKey !== this.getPageKey()) {
      this.endNavigationSelection();
    }
    if (this.navigationLockAnchorId) {
      return;
    }

    if (this.selectedAnchorId) {
      const selectedItem =
        this.items.find((item) => item.anchorId === this.selectedAnchorId) ||
        this.findSelectedItemByKey();
      if (selectedItem) {
        this.selectedAnchorId = selectedItem.anchorId;
        this.setCurrentItem(selectedItem);
        return;
      }
      this.selectedAnchorId = null;
      this.selectedItemKey = null;
    }

    const currentItem = this.getCurrentItemAtPosition();
    if (currentItem) {
      this.setCurrentItem(currentItem);
    } else {
      this.currentIndex = -1;
      this.onHighlight?.(null);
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

  private lockNavigation(anchorId: string, navigationDistance = 0, usesSmooth = false): void {
    this.navigationGeneration += 1;
    this.navigationLockAnchorId = anchorId;
    this.navigationLastScrollTop = null;
    this.navigationLastTargetOffset = null;
    this.navigationStableFrames = 0;
    this.navigationCorrectionAttempts = 0;
    this.navigationMaxCorrections = this.getMaxCorrectionAttempts(navigationDistance);
    this.navigationUsesSmooth = usesSmooth;
    this.navigationObservedMovement = false;
    this.navigationSettledSince = null;
    this.navigationCorrection = null;
    this.navigationPageKey = this.getPageKey();
    this.navigationInitialRoot = this.scrollRoot;
    // Keep the original initial wait plus its finite 1200ms retry windows.
    this.navigationDeadline = performance.now() + this.getNavigationLockDuration(navigationDistance) +
      this.navigationMaxCorrections * 1200;

    const targetItem = this.items.find((item) => item.anchorId === anchorId);
    if (targetItem) {
      this.setCurrentItem(targetItem);
    }

    this.clearNavigationLockTimers();
    this.watchNavigationTarget();
    this.scheduleNavigationLockTimeout(this.getNavigationLockDuration(navigationDistance));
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
    this.navigationGeneration += 1;
    this.navigationLastScrollTop = null;
    this.navigationLastTargetOffset = null;
    this.navigationStableFrames = 0;
    this.navigationCorrectionAttempts = 0;
    this.navigationMaxCorrections = ScrollTracker.NAVIGATION_BASE_MAX_CORRECTIONS;
    this.navigationUsesSmooth = false;
    this.navigationObservedMovement = false;
    this.navigationSettledSince = null;
    this.navigationCorrection = null;
    this.clearNavigationLockTimers();
    if (!this.selectedAnchorId) {
      this.schedulePositionUpdate();
    }
  }

  private scheduleNavigationLockTimeout(delayMs: number): void {
    if (!this.navigationLockAnchorId) {
      return;
    }

    if (this.navigationLockMaxTimer !== null) {
      window.clearTimeout(this.navigationLockMaxTimer);
    }

    const generation = this.navigationGeneration;
    const delay = Math.max(0, Math.min(delayMs, this.navigationDeadline - performance.now()));
    this.navigationTimeoutAt = performance.now() + delay;
    this.navigationLockMaxTimer = window.setTimeout(() => {
      if (generation !== this.navigationGeneration || !this.navigationLockAnchorId) {
        return;
      }

      const targetOffset = this.getNavigationTargetOffset(this.navigationLockAnchorId);
      if (this.navigationPageKey !== this.getPageKey() || performance.now() >= this.navigationDeadline || targetOffset === null) {
        this.endNavigationSelection();
        return;
      }
      const reached = this.hasReachedTarget(this.navigationLockAnchorId, targetOffset);
      if (reached) {
        this.releaseNavigationLock();
        return;
      }
      const needsCorrection =
        targetOffset !== null &&
        Math.abs(targetOffset) > ScrollTracker.NAVIGATION_CORRECTION_THRESHOLD &&
        this.canAutoCorrectNavigation() &&
        this.navigationCorrectionAttempts < this.navigationMaxCorrections;

      if (needsCorrection) {
        // Let an outstanding native smooth correction finish before reissuing.
        if (!this.navigationCorrection) this.correctNavigation(this.navigationLockAnchorId);
        this.scheduleNavigationLockTimeout(1200);
        return;
      }

      this.endNavigationSelection();
    }, delay);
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

    const generation = this.navigationGeneration;
    const tick = () => {
      if (generation !== this.navigationGeneration || !this.navigationLockAnchorId) {
        return;
      }

      if (this.navigationPageKey !== this.getPageKey() || performance.now() >= this.navigationDeadline) {
        this.endNavigationSelection();
        return;
      }

      const element = this.getElementByAnchor(this.navigationLockAnchorId);
      if (element) {
        const root = findScrollContainer(element);
        if (root !== this.scrollRoot) {
          this.scrollRoot = root;
          this.updateScrollListenerTargets();
          this.navigationLastScrollTop = null;
          this.navigationLastTargetOffset = null;
          this.navigationSettledSince = null;
          this.navigationCorrection = null;
        }
      }

      const targetOffset = this.getNavigationTargetOffset(this.navigationLockAnchorId);
      if (targetOffset === null) {
        this.endNavigationSelection();
        return;
      }

      const currentScrollTop = this.getCurrentScrollTop();
      if (
        this.navigationLastScrollTop !== null &&
        Math.abs(currentScrollTop - this.navigationLastScrollTop) >=
          ScrollTracker.NAVIGATION_MOVEMENT_THRESHOLD
      ) {
        this.navigationObservedMovement = true;
      }
      const isScrollSettled =
        this.navigationLastScrollTop !== null &&
        Math.abs(currentScrollTop - this.navigationLastScrollTop) < 0.5;
      const isTargetSettled =
        this.navigationLastTargetOffset !== null &&
        Math.abs(targetOffset - this.navigationLastTargetOffset) < 0.5;
      if (isScrollSettled && isTargetSettled) {
        this.navigationSettledSince ??= performance.now();
      } else {
        this.navigationSettledSince = null;
      }
      const settled = this.navigationSettledSince !== null &&
        performance.now() - this.navigationSettledSince >= ScrollTracker.NAVIGATION_CORRECTION_SETTLE_MS;
      const reached = isScrollSettled && isTargetSettled &&
        this.hasReachedTarget(this.navigationLockAnchorId, targetOffset);
      this.navigationStableFrames = reached ? this.navigationStableFrames + 1 : 0;
      if (this.navigationStableFrames >= ScrollTracker.NAVIGATION_STABLE_FRAMES) {
        this.releaseNavigationLock();
        return;
      }
      const needsCorrection =
        !reached &&
        Math.abs(targetOffset) > ScrollTracker.NAVIGATION_CORRECTION_THRESHOLD &&
        this.canAutoCorrectNavigation() &&
        this.navigationCorrectionAttempts < this.navigationMaxCorrections;

      if (!reached && settled && this.navigationCorrection) {
        const snapshot = this.getCorrectionSnapshot(this.navigationLockAnchorId);
        const previous = this.navigationCorrection;
        this.navigationCorrection = null;
        if (snapshot && snapshot.element === previous.element && snapshot.root === previous.root &&
          snapshot.height === previous.height && snapshot.viewport === previous.viewport &&
          Math.abs(snapshot.target - previous.target) < 0.5 && snapshot.error >= previous.error - 0.5) {
          this.endNavigationSelection();
          return;
        }
      }

      if (settled && needsCorrection) {
        this.correctNavigation(this.navigationLockAnchorId);
        if (!this.navigationLockAnchorId) return;
      } else if (!reached && settled && this.canAutoCorrectNavigation() &&
        this.navigationCorrectionAttempts >= this.navigationMaxCorrections) {
        this.endNavigationSelection();
        return;
      }

      this.navigationLastScrollTop = this.getCurrentScrollTop();
      this.navigationLastTargetOffset = this.getNavigationTargetOffset(this.navigationLockAnchorId);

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
    return Math.min(bounds.top + this.getNavigationScrollOffset(), bounds.bottom - 24);
  }

  private getNavigationScrollOffset(): number {
    return SCROLL_CONFIG.TOP_OFFSET + ScrollTracker.NAVIGATION_ACTIVE_MARGIN;
  }

  private getNavigationDistance(anchorId: string): number {
    const targetOffset = this.getNavigationTargetOffset(anchorId);
    return targetOffset === null ? 0 : Math.abs(targetOffset);
  }

  private getNavigationLockDuration(navigationDistance: number): number {
    const adaptiveDuration =
      ScrollTracker.NAVIGATION_MIN_LOCK_MS +
      navigationDistance * ScrollTracker.NAVIGATION_LOCK_MS_PER_PIXEL;

    return Math.max(
      ScrollTracker.NAVIGATION_MIN_LOCK_MS,
      Math.min(ScrollTracker.NAVIGATION_MAX_LOCK_MS, adaptiveDuration)
    );
  }

  private getMaxCorrectionAttempts(navigationDistance: number): number {
    if (navigationDistance >= 5000) {
      return 5;
    }
    if (navigationDistance >= 2500) {
      return 4;
    }
    if (navigationDistance >= 1200) {
      return 3;
    }

    return ScrollTracker.NAVIGATION_BASE_MAX_CORRECTIONS;
  }

  private canAutoCorrectNavigation(): boolean {
    // An animation on a detached root cannot produce movement on its replacement.
    return !this.navigationUsesSmooth || this.navigationObservedMovement || this.scrollRoot !== this.navigationInitialRoot;
  }

  private getCurrentScrollTop(): number {
    if (this.scrollRoot) {
      return this.scrollRoot.scrollTop;
    }

    return window.scrollY || document.documentElement.scrollTop;
  }

  private getNavigationTargetOffset(anchorId: string): number | null {
    const element = this.getElementByAnchor(anchorId);
    if (!element) {
      return null;
    }

    const elementRect = element.getBoundingClientRect();
    if (this.scrollRoot) {
      const rootRect = this.scrollRoot.getBoundingClientRect();
      return elementRect.top - (rootRect.top + this.getNavigationScrollOffset());
    }

    return elementRect.top - this.getNavigationScrollOffset();
  }

  private scrollAnchorIntoView(anchorId: string, behavior: ScrollBehavior): boolean {
    const element = this.getElementByAnchor(anchorId);
    if (!element) {
      return false;
    }

    const runtimeScrollRoot = findScrollContainer(element);
    if (runtimeScrollRoot !== this.scrollRoot) {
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

      if (!Number.isFinite(targetY)) return false;

      this.scrollRoot.scrollTo({
        // Reverse-flow containers use negative scrollTop; the browser owns
        // clamping to the actual scroll range for both layout directions.
        top: targetY,
        behavior,
      });
      return true;
    }

    const rect = element.getBoundingClientRect();
    const scrollTop = window.scrollY || document.documentElement.scrollTop;
    const targetY = rect.top + scrollTop - this.getNavigationScrollOffset();

    if (!Number.isFinite(targetY)) return false;

    window.scrollTo({
      top: targetY,
      behavior,
    });

    return true;
  }

  private startNavigationSelection(anchorId: string): void {
    this.selectedAnchorId = anchorId;
    this.selectionPageKey = this.getPageKey();
    const targetItem = this.items.find((item) => item.anchorId === anchorId);
    if (targetItem) {
      this.selectedItemKey = {
        text: targetItem.text,
        level: targetItem.level,
        elementPath: targetItem.elementPath,
      };
      this.setCurrentItem(targetItem);
      return;
    }

    this.selectedItemKey = null;
  }

  private endNavigationSelection(): void {
    if (!this.selectedAnchorId && !this.navigationLockAnchorId) {
      return;
    }

    this.selectedAnchorId = null;
    this.selectedItemKey = null;
    this.selectionPageKey = '';
    this.releaseNavigationLock();
    this.schedulePositionUpdate();
  }

  private findSelectedItemByKey(): OutlineItem | null {
    if (!this.selectedItemKey) {
      return null;
    }

    const exactMatch = this.items.find(
      (item) =>
        item.text === this.selectedItemKey?.text &&
        item.level === this.selectedItemKey?.level &&
        item.elementPath === this.selectedItemKey?.elementPath
    );
    if (exactMatch) {
      return exactMatch;
    }

    return (
      this.items.find(
        (item) =>
          item.text === this.selectedItemKey?.text &&
          item.level === this.selectedItemKey?.level
      ) || null
    );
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

    return null;
  }

  private getPageKey(): string {
    // SPA routes can identify documents through query parameters. In-page
    // hashes retain the existing selection and do not start a new document.
    return window.location.origin + window.location.pathname + window.location.search;
  }

  private hasReachedTarget(anchorId: string, offset: number): boolean {
    if (Math.abs(offset) <= ScrollTracker.NAVIGATION_SETTLE_THRESHOLD) return true;
    // The 6–18px tolerance and constrained endpoints are accepted only after
    // the motion has settled, not while an animation passes through them.
    if (this.navigationSettledSince === null ||
      performance.now() - this.navigationSettledSince < ScrollTracker.NAVIGATION_CORRECTION_SETTLE_MS) return false;
    const element = this.getElementByAnchor(anchorId);
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    const bounds = this.getVisibleBounds();
    const height = bounds.bottom - bounds.top;
    const readable = height > 0 && rect.height > 0 && rect.top >= bounds.top - 1 &&
      (rect.height <= height ? rect.bottom <= bounds.bottom + 1 : rect.top + 24 <= bounds.bottom);
    if (!readable) return false;
    if (Math.abs(offset) <= ScrollTracker.NAVIGATION_CORRECTION_THRESHOLD) return true;
    const root = this.scrollRoot || document.documentElement;
    const span = Math.max(0, root.scrollHeight - (this.scrollRoot ? root.clientHeight : window.innerHeight));
    const position = this.getCurrentScrollTop();
    const reverse = this.scrollRoot && (position < -0.5 || getComputedStyle(this.scrollRoot).flexDirection === 'column-reverse');
    const min = reverse ? -span : 0;
    const max = reverse ? 0 : span;
    const requested = position + offset;
    return requested < min && Math.abs(position - min) < 1 ||
      requested > max && Math.abs(position - max) < 1;
  }

  private getCorrectionSnapshot(anchorId: string): NonNullable<ScrollTracker['navigationCorrection']> | null {
    const element = this.getElementByAnchor(anchorId);
    const offset = this.getNavigationTargetOffset(anchorId);
    if (!element || offset === null) return null;
    const root = this.scrollRoot || document.documentElement;
    return { element, root: this.scrollRoot, height: root.scrollHeight,
      viewport: this.scrollRoot ? root.clientHeight : window.innerHeight,
      target: this.getCurrentScrollTop() + offset, error: Math.abs(offset) };
  }

  private correctNavigation(anchorId: string): void {
    this.navigationCorrection = this.getCorrectionSnapshot(anchorId);
    this.navigationCorrectionAttempts += 1;
    if (!this.scrollAnchorIntoView(anchorId, this.navigationUsesSmooth ? 'auto' : 'instant')) {
      this.endNavigationSelection();
      return;
    }
    this.navigationStableFrames = 0;
    this.navigationSettledSince = null;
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
