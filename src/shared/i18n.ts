type LocalizableRoot = Document | DocumentFragment | Element;

const ATTRIBUTE_MESSAGE_KEYS = [
  { dataAttribute: 'data-i18n-placeholder', targetAttribute: 'placeholder' },
  { dataAttribute: 'data-i18n-title', targetAttribute: 'title' },
  { dataAttribute: 'data-i18n-aria-label', targetAttribute: 'aria-label' },
  { dataAttribute: 'data-i18n-alt', targetAttribute: 'alt' },
] as const;

export function getMessage(
  key: string,
  substitutions?: string | string[],
  fallback = ''
): string {
  try {
    const message = chrome.i18n?.getMessage(key, substitutions as string | string[] | undefined);
    return message || fallback;
  } catch {
    return fallback;
  }
}

export function getUiLanguage(): string {
  try {
    return chrome.i18n?.getUILanguage?.() || 'en';
  } catch {
    return 'en';
  }
}

export function localizeDocument(root: LocalizableRoot = document): void {
  if (root === document) {
    document.documentElement.lang = normalizeLanguageTag(getUiLanguage());
  }

  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((element) => {
    const key = element.getAttribute('data-i18n');
    if (!key) return;

    const message = getMessage(key);
    if (message) {
      element.textContent = message;
    }
  });

  ATTRIBUTE_MESSAGE_KEYS.forEach(({ dataAttribute, targetAttribute }) => {
    root.querySelectorAll<HTMLElement>(`[${dataAttribute}]`).forEach((element) => {
      const key = element.getAttribute(dataAttribute);
      if (!key) return;

      const message = getMessage(key);
      if (message) {
        element.setAttribute(targetAttribute, message);
      }
    });
  });
}

function normalizeLanguageTag(language: string): string {
  if (!language) {
    return 'en';
  }

  return language.replace('_', '-');
}
