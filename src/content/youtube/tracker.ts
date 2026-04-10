import type { OutlineItem } from '../../shared/types';

export class TranscriptTracker {
  private items: OutlineItem[] = [];
  private currentIndex = -1;
  private onHighlight?: (item: OutlineItem | null) => void;
  private video: HTMLVideoElement | null = null;
  private timeHandler: (() => void) | null = null;
  private retryTimer: number | null = null;

  constructor(onHighlight?: (item: OutlineItem | null) => void) {
    this.onHighlight = onHighlight;
  }

  init(items: OutlineItem[]): void {
    this.destroy();
    this.items = items.filter(
      (item): item is OutlineItem & Required<Pick<OutlineItem, 'startTime' | 'endTime'>> =>
        typeof item.startTime === 'number' && typeof item.endTime === 'number'
    );

    this.attachToVideo();
    this.scheduleRetry();
    this.updateCurrentPosition();
  }

  destroy(): void {
    if (this.video && this.timeHandler) {
      this.video.removeEventListener('timeupdate', this.timeHandler);
      this.video.removeEventListener('seeked', this.timeHandler);
      this.video.removeEventListener('loadedmetadata', this.timeHandler);
    }

    if (this.retryTimer !== null) {
      window.clearInterval(this.retryTimer);
      this.retryTimer = null;
    }

    this.video = null;
    this.timeHandler = null;
    this.currentIndex = -1;
  }

  seekToAnchor(anchorId: string): void {
    const target = this.items.find((item) => item.anchorId === anchorId);
    if (!target || typeof target.startTime !== 'number') {
      return;
    }

    if (!this.video) {
      this.attachToVideo();
    }

    if (!this.video) {
      return;
    }

    this.video.currentTime = Math.max(0, target.startTime);
    this.setCurrentItem(target);
  }

  updateCurrentPosition(): void {
    if (!this.video || this.items.length === 0) {
      return;
    }

    const time = this.video.currentTime;
    let activeItem: OutlineItem | null = null;

    for (const item of this.items) {
      if (typeof item.startTime !== 'number' || typeof item.endTime !== 'number') {
        continue;
      }

      if (time >= item.startTime && time < item.endTime) {
        activeItem = item;
        break;
      }

      if (time >= item.startTime) {
        activeItem = item;
      }
    }

    if (activeItem) {
      this.setCurrentItem(activeItem);
    } else if (this.items[0]) {
      this.setCurrentItem(this.items[0]);
    }
  }

  private attachToVideo(): void {
    const nextVideo = document.querySelector('video');
    if (!(nextVideo instanceof HTMLVideoElement)) {
      return;
    }

    if (this.video === nextVideo) {
      return;
    }

    if (this.video && this.timeHandler) {
      this.video.removeEventListener('timeupdate', this.timeHandler);
      this.video.removeEventListener('seeked', this.timeHandler);
      this.video.removeEventListener('loadedmetadata', this.timeHandler);
    }

    this.video = nextVideo;
    this.timeHandler = () => {
      this.updateCurrentPosition();
    };

    this.video.addEventListener('timeupdate', this.timeHandler, { passive: true });
    this.video.addEventListener('seeked', this.timeHandler, { passive: true });
    this.video.addEventListener('loadedmetadata', this.timeHandler, { passive: true });
  }

  private scheduleRetry(): void {
    if (this.retryTimer !== null) {
      return;
    }

    this.retryTimer = window.setInterval(() => {
      this.attachToVideo();
      this.updateCurrentPosition();
    }, 1000);
  }

  private setCurrentItem(item: OutlineItem): void {
    if (item.index === this.currentIndex) {
      return;
    }

    this.currentIndex = item.index;
    this.onHighlight?.(item);
  }
}
