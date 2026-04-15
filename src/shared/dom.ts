/**
 * DOM 工具函数
 */

/**
 * 从根节点向下查找元素
 */
export function querySelector<T extends Element = Element>(
  root: Element | Document,
  selector: string
): T | null {
  return root.querySelector(selector);
}

/**
 * 从根节点向下查找所有元素
 */
export function querySelectorAll<T extends Element = Element>(
  root: Element | Document,
  selector: string
): T[] {
  return Array.from(root.querySelectorAll(selector));
}

/**
 * 检查元素是否可见
 */
export function isElementVisible(el: Element): boolean {
  const style = window.getComputedStyle(el);
  return (
    style.display !== 'none' &&
    style.visibility !== 'hidden' &&
    style.opacity !== '0' &&
    el.getBoundingClientRect().width > 0 &&
    el.getBoundingClientRect().height > 0
  );
}

/**
 * 获取元素的文本内容（递归获取纯文本）
 */
export function getElementText(el: Element): string {
  return el.textContent?.trim() || '';
}

/**
 * 生成稳定的元素路径
 */
export function getElementPath(el: Element): string {
  const path: string[] = [];
  let current: Element | null = el;

  while (current && current !== document.body) {
    let selector = current.tagName.toLowerCase();
    if (current.id) {
      selector += `#${current.id}`;
      path.unshift(selector);
      break;
    } else {
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(
          (c) => c.tagName === current!.tagName
        );
        if (siblings.length > 1) {
          const index = siblings.indexOf(current) + 1;
          selector += `:nth-of-type(${index})`;
        }
      }
      path.unshift(selector);
    }
    current = current.parentElement;
  }

  return path.join(' > ');
}

/**
 * 从元素路径恢复元素
 */
export function getElementByPath(path: string): Element | null {
  try {
    return document.querySelector(path);
  } catch {
    return null;
  }
}

/**
 * 判断元素是否为可滚动容器
 */
export function isScrollableElement(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement)) {
    return false;
  }

  const style = window.getComputedStyle(el);
  const overflowY = style.overflowY.toLowerCase();
  const isScrollableOverflow =
    overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';

  return isScrollableOverflow && el.scrollHeight > el.clientHeight + 24;
}

/**
 * 从当前元素向上查找最近的可滚动祖先
 */
export function findScrollContainer(start: Element | null): HTMLElement | null {
  let current: Element | null = start instanceof Element ? start : null;

  while (current) {
    if (current === document.body || current === document.documentElement) {
      break;
    }

    if (isScrollableElement(current)) {
      return current;
    }

    current = current.parentElement;
  }

  return null;
}

/**
 * 生成标题 slug
 */
export function generateSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .substring(0, 50);
}

/**
 * 生成稳定的短哈希，用于构造可复现的锚点 ID。
 */
export function hashString(value: string): string {
  let hash = 2166136261;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return (hash >>> 0).toString(36);
}

/**
 * 转义 HTML 字符，避免将页面文本直接注入 innerHTML。
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 防抖函数
 */
export function debounce<T extends (...args: unknown[]) => void>(
  fn: T,
  delay: number
): (...args: Parameters<T>) => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return (...args: Parameters<T>) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

/**
 * 节流函数
 */
export function throttle<T extends (...args: unknown[]) => void>(
  fn: T,
  limit: number
): (...args: Parameters<T>) => void {
  let inThrottle = false;
  return (...args: Parameters<T>) => {
    if (!inThrottle) {
      fn(...args);
      inThrottle = true;
      setTimeout(() => (inThrottle = false), limit);
    }
  };
}
