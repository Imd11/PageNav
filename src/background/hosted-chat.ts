import type { HostedChatTarget, PreparedPageSource } from '../shared/types';

type UploadAttempt = {
  fileName: string;
  mimeType: string;
  content: string;
};

type UploadScriptResult = {
  success: boolean;
  error?: string;
  verified?: boolean;
};

type HostedChatPageConfig = {
  attachTerms: string[];
  composerTerms: string[];
  fileMenuTerms: string[];
  failureTerms: string[];
  productName: string;
  signInTerms: string[];
};

type HostedChatConfig = {
  allowedOrigins: string[];
  page: HostedChatPageConfig;
  popupAllowedOrigins?: string[];
  popupUrlPatterns?: string[];
  productName: string;
  startUrl: string;
  urlPatterns: string[];
};

const HOSTED_CHAT_CONFIG: Record<HostedChatTarget, HostedChatConfig> = {
  chatgpt: {
    allowedOrigins: ['https://chatgpt.com', 'https://chat.openai.com'],
    page: {
      attachTerms: [
        'attach',
        'attach files',
        'add photos & files',
        'add photos and files',
        'upload from your computer',
        'upload files',
        'upload file',
        'plus',
        '附件',
        '附加文件',
        '上传文件',
        '添加文件',
      ],
      composerTerms: ['ask anything', 'message chatgpt', '给 chatgpt 发送消息', '询问任何问题'],
      failureTerms: [
        'upload failed',
        'failed to upload',
        'couldn’t upload',
        "couldn't upload",
        'unsupported file',
        'error uploading',
        '上传失败',
        '不支持',
      ],
      fileMenuTerms: [
        'upload from computer',
        'upload file',
        'upload files',
        'browse files',
        'files',
        'documents',
        '从电脑上传',
        '从计算机上传',
        '上传文件',
      ],
      productName: 'ChatGPT',
      signInTerms: ['log in', 'sign up', 'continue with google', '登录', '登入'],
    },
    productName: 'ChatGPT',
    startUrl: 'https://chatgpt.com/',
    urlPatterns: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
  },
  gemini: {
    allowedOrigins: ['https://gemini.google.com'],
    page: {
      attachTerms: [
        'add files',
        'upload file',
        'upload files',
        'plus',
        'insert assets',
        'attachments',
        '附件',
        '上传文件',
        '添加文件',
      ],
      composerTerms: ['ask gemini', 'enter a prompt here', '输入提示', '向 gemini 提问'],
      failureTerms: [
        'upload failed',
        'failed to upload',
        'unsupported',
        'not supported',
        'too large',
        '上传失败',
        '不支持',
        '文件过大',
      ],
      fileMenuTerms: [
        'upload from computer',
        'upload file',
        'upload files',
        'browse',
        'computer',
        'device',
        '从计算机上传',
        '从设备上传',
        '上传文件',
      ],
      productName: 'Gemini',
      signInTerms: ['sign in', 'log in', '登录', '登入'],
    },
    popupAllowedOrigins: ['https://one.google.com', 'https://accounts.google.com'],
    popupUrlPatterns: ['https://one.google.com/*', 'https://accounts.google.com/*'],
    productName: 'Gemini',
    startUrl: 'https://gemini.google.com/app',
    urlPatterns: ['https://gemini.google.com/*'],
  },
};

export async function sendPreparedSourceToHostedChat(
  target: HostedChatTarget,
  source: PreparedPageSource
): Promise<{ url: string }> {
  const config = HOSTED_CHAT_CONFIG[target];
  const tabId = await openHostedChatTab(config);
  const attempts = [buildMarkdownUploadAttempt(source), buildPlainTextUploadAttempt(source)];
  const errors: string[] = [];
  let knownPopupTabIds = await getHostedChatPopupTabIds(config);

  for (const attempt of attempts) {
    const result = await executeUploadAttempt(tabId, config.page, attempt);
    if (result?.success) {
      await chrome.tabs.update(tabId, { active: true });
      const currentTab = await chrome.tabs.get(tabId);
      return { url: currentTab.url || config.startUrl };
    }

    if (shouldTryPopupUpload(config, result)) {
      const popupResult = await handleHostedChatPopupFlow(tabId, config, attempt, knownPopupTabIds);
      knownPopupTabIds = await getHostedChatPopupTabIds(config);

      if (popupResult?.success) {
        await chrome.tabs.update(tabId, { active: true });
        const currentTab = await chrome.tabs.get(tabId);
        return { url: currentTab.url || config.startUrl };
      }

      if (popupResult?.error) {
        errors.push(popupResult.error);
        continue;
      }
    }

    errors.push(result?.error || `${config.productName} did not accept ${attempt.fileName}.`);
  }

  throw new Error(errors.join(' | ') || `Failed to send this page to ${config.productName}.`);
}

function shouldTryPopupUpload(
  config: HostedChatConfig,
  result: UploadScriptResult | undefined
): boolean {
  if (!config.popupUrlPatterns?.length) {
    return false;
  }

  return !!result?.error && /upload input was not found/i.test(result.error);
}

async function handleHostedChatPopupFlow(
  mainTabId: number,
  config: HostedChatConfig,
  attempt: UploadAttempt,
  knownPopupTabIds: number[]
): Promise<UploadScriptResult | undefined> {
  const popupTab = await waitForHostedChatPopupTab(config, knownPopupTabIds);
  if (popupTab?.id) {
    try {
      await waitForHostedChatReady(popupTab.id, config.popupAllowedOrigins || config.allowedOrigins);
      const popupResult = await executeUploadAttempt(popupTab.id, config.page, attempt);
      if (popupResult?.success) {
        return popupResult;
      }

      const retryMainResult = await executeUploadAttempt(mainTabId, config.page, attempt);
      if (retryMainResult?.success) {
        return retryMainResult;
      }

      if (popupResult?.error && retryMainResult?.error) {
        return {
          success: false,
          error: `${popupResult.error} | ${retryMainResult.error}`,
        };
      }

      return retryMainResult?.error ? retryMainResult : popupResult;
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : `Failed to complete ${config.productName} popup upload flow.`,
      };
    }
  }

  return undefined;
}

async function waitForHostedChatPopupTab(
  config: HostedChatConfig,
  knownPopupTabIds: number[]
): Promise<chrome.tabs.Tab | null> {
  if (!config.popupUrlPatterns?.length) {
    return null;
  }

  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    const popupTabs = await getHostedChatPopupTabs(config);
    const freshPopup =
      popupTabs.find((tab) => typeof tab.id === 'number' && !knownPopupTabIds.includes(tab.id)) ||
      popupTabs[0] ||
      null;

    if (freshPopup?.id) {
      return freshPopup;
    }

    await delay(150);
  }

  return null;
}

async function getHostedChatPopupTabIds(config: HostedChatConfig): Promise<number[]> {
  const popupTabs = await getHostedChatPopupTabs(config);
  return popupTabs
    .map((tab) => tab.id)
    .filter((id): id is number => typeof id === 'number');
}

async function getHostedChatPopupTabs(config: HostedChatConfig): Promise<chrome.tabs.Tab[]> {
  if (!config.popupUrlPatterns?.length) {
    return [];
  }

  return chrome.tabs.query({ url: config.popupUrlPatterns });
}

async function openHostedChatTab(config: HostedChatConfig): Promise<number> {
  const tab = await chrome.tabs.create({
    active: false,
    url: config.startUrl,
  });

  if (!tab.id) {
    throw new Error(`Unable to open ${config.productName}.`);
  }

  await waitForHostedChatReady(tab.id, config.allowedOrigins);
  return tab.id;
}

async function waitForHostedChatReady(tabId: number, allowedOrigins: string[]): Promise<void> {
  const deadline = Date.now() + 15000;

  while (Date.now() < deadline) {
    const currentTab = await chrome.tabs.get(tabId);
    if (allowedOrigins.some((origin) => currentTab.url?.startsWith(origin))) {
      try {
        const executionResults = await chrome.scripting.executeScript({
          func: () => document.readyState !== 'loading' && !!document.body,
          target: { tabId },
        });
        if (executionResults[0]?.result) {
          return;
        }
      } catch {
        // The page is still navigating; continue polling.
      }
    }

    await delay(150);
  }

  throw new Error('The target chat page did not become ready in time.');
}

async function executeUploadAttempt(
  tabId: number,
  config: HostedChatPageConfig,
  attempt: UploadAttempt
): Promise<UploadScriptResult | undefined> {
  const executionResults = await chrome.scripting.executeScript({
    args: [config, attempt],
    func: uploadPreparedSourceInHostedChatPage,
    target: { tabId },
  });

  return executionResults[0]?.result as UploadScriptResult | undefined;
}

function buildMarkdownUploadAttempt(source: PreparedPageSource): UploadAttempt {
  const normalizedName = source.fileName.endsWith('.md') ? source.fileName : `${source.fileName}.md`;
  return {
    content: source.markdown,
    fileName: normalizedName,
    mimeType: 'text/markdown',
  };
}

function buildPlainTextUploadAttempt(source: PreparedPageSource): UploadAttempt {
  const normalizedName = source.fileName.endsWith('.md') ? source.fileName : `${source.fileName}.md`;
  return {
    content: source.textContent || source.markdown,
    fileName: normalizedName.replace(/\.md$/i, '.txt'),
    mimeType: 'text/plain',
  };
}

async function uploadPreparedSourceInHostedChatPage(
  config: HostedChatPageConfig,
  attempt: UploadAttempt
): Promise<UploadScriptResult> {
  try {
    const delay = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
    const verificationTerms = [
      attempt.fileName.toLowerCase(),
      attempt.fileName.replace(/\.[^.]+$/, '').toLowerCase(),
    ].filter(Boolean);

    const collectDeepElements = (root: ParentNode): Element[] => {
      const elements = Array.from(root.querySelectorAll('*'));
      const shadowElements = elements.flatMap((element) =>
        element.shadowRoot ? collectDeepElements(element.shadowRoot) : []
      );
      return [...elements, ...shadowElements];
    };

    const normalizeText = (value: string | null | undefined): string =>
      (value || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const describeElement = (element: Element): string =>
      normalizeText(
        [
          element.textContent || '',
          element.getAttribute('aria-label') || '',
          element.getAttribute('title') || '',
          element.getAttribute('data-testid') || '',
          element.getAttribute('placeholder') || '',
        ].join(' ')
      );

    const isElementVisible = (element: Element): boolean => {
      if (!(element instanceof HTMLElement)) {
        return false;
      }

      const style = window.getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }

      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const countOccurrences = (haystack: string, needle: string): number => {
      if (!needle) {
        return 0;
      }

      let count = 0;
      let index = haystack.indexOf(needle);
      while (index !== -1) {
        count += 1;
        index = haystack.indexOf(needle, index + needle.length);
      }

      return count;
    };

    const acceptSupportsDocuments = (accept: string): boolean => {
      const normalized = accept.toLowerCase().trim();
      if (!normalized) {
        return true;
      }

      const tokens = normalized
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);

      if (tokens.length === 0) {
        return true;
      }

      const supportsDocument = tokens.some((token) =>
        /(^text\/)|(^application\/)|(\.txt$)|(\.md$)|(\.markdown$)|(\.pdf$)|(\.docx?$)/.test(token)
      );
      const imageOnly = tokens.every((token) => token.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|heic)$/.test(token));
      return supportsDocument || !imageOnly;
    };

    const getClickableTarget = (element: Element, boundaryRoot: ParentNode): HTMLElement | null => {
      let current: HTMLElement | null = element instanceof HTMLElement ? element : null;
      const stopAt = boundaryRoot instanceof HTMLElement ? boundaryRoot.parentElement : null;

      while (current && current !== stopAt) {
        if (!isElementVisible(current)) {
          current = current.parentElement;
          continue;
        }

        if (current.hasAttribute('disabled') || current.getAttribute('aria-disabled') === 'true') {
          current = current.parentElement;
          continue;
        }

        const role = normalizeText(current.getAttribute('role'));
        const tabIndex = current.getAttribute('tabindex');
        const hasClickHandler =
          typeof (current as HTMLElement & { onclick?: unknown }).onclick === 'function' ||
          current.hasAttribute('jsaction') ||
          current.hasAttribute('data-action') ||
          current.hasAttribute('ng-click');
        const isSemanticallyInteractive =
          current instanceof HTMLButtonElement ||
          current instanceof HTMLAnchorElement ||
          current instanceof HTMLLabelElement ||
          role === 'button' ||
          role === 'menuitem' ||
          role === 'option' ||
          role === 'link' ||
          role === 'tab' ||
          tabIndex === '0' ||
          tabIndex === '-1' ||
          hasClickHandler ||
          window.getComputedStyle(current).cursor === 'pointer';

        if (isSemanticallyInteractive) {
          return current;
        }

        current = current.parentElement;
      }

      return null;
    };

    const findClickableByTerms = (terms: string[], root: ParentNode = document): HTMLElement | null => {
      const candidates = collectDeepElements(root).filter((element) => {
        if (!(element instanceof HTMLElement)) {
          return false;
        }

        if (!isElementVisible(element)) {
          return false;
        }

        const descriptor = describeElement(element);
        return terms.some((term) => descriptor.includes(normalizeText(term)));
      });

      for (const candidate of candidates) {
        const clickableTarget = getClickableTarget(candidate, root);
        if (clickableTarget) {
          return clickableTarget;
        }
      }

      return null;
    };

    const clickElement = (element: HTMLElement | null): boolean => {
      if (!element) {
        return false;
      }

      const rect = element.getBoundingClientRect();
      const clientX = rect.left + Math.max(1, Math.min(rect.width - 1, rect.width / 2 || 1));
      const clientY = rect.top + Math.max(1, Math.min(rect.height - 1, rect.height / 2 || 1));
      const eventInit: MouseEventInit = {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        composed: true,
        view: window,
      };

      element.focus?.();
      element.dispatchEvent(new PointerEvent('pointerdown', eventInit));
      element.dispatchEvent(new MouseEvent('mousedown', eventInit));
      element.dispatchEvent(new PointerEvent('pointerup', eventInit));
      element.dispatchEvent(new MouseEvent('mouseup', eventInit));
      element.dispatchEvent(new MouseEvent('click', eventInit));
      return true;
    };

    const waitFor = async <T>(
      readValue: () => T | null,
      timeoutMs: number,
      intervalMs = 100
    ): Promise<T | null> => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const value = readValue();
        if (value) {
          return value;
        }
        await delay(intervalMs);
      }
      return null;
    };

    const findUploadInput = (root: ParentNode = document): HTMLInputElement | null => {
      const inputs = collectDeepElements(root).filter(
        (element): element is HTMLInputElement =>
          element instanceof HTMLInputElement &&
          element.type === 'file' &&
          !element.disabled &&
          acceptSupportsDocuments(element.getAttribute('accept') || '')
      );

      return inputs[0] || null;
    };

    const findComposerInput = (): HTMLElement | null => {
      const directCandidates = collectDeepElements(document).filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          isElementVisible(element) &&
          ((element instanceof HTMLTextAreaElement && !element.disabled) ||
            element.getAttribute('contenteditable') === 'true' ||
            element.getAttribute('role') === 'textbox')
      );

      const termMatched = directCandidates.find((element) => {
        const descriptor = describeElement(element);
        return config.composerTerms.some((term) => descriptor.includes(normalizeText(term)));
      });

      return termMatched || directCandidates[0] || null;
    };

    const getComposerRoot = (): ParentNode | null => {
      const composer = findComposerInput();
      if (!composer) {
        return null;
      }

      return (
        composer.closest('form') ||
        composer.closest('[data-testid*="composer"]') ||
        composer.closest('[class*="composer"]') ||
        composer.parentElement ||
        null
      );
    };

    const findAttachButtonNearComposer = (): HTMLElement | null => {
      const composerRoot = getComposerRoot();
      if (!composerRoot) {
        return null;
      }

      const explicitMatch = findClickableByTerms(config.attachTerms, composerRoot);
      if (explicitMatch) {
        return explicitMatch;
      }

      const buttons = collectDeepElements(composerRoot).filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          isElementVisible(element) &&
          !element.hasAttribute('disabled') &&
          getClickableTarget(element, composerRoot) !== null
      );

      const composerRect =
        composerRoot instanceof HTMLElement ? composerRoot.getBoundingClientRect() : null;
      const iconOnlyButtons = buttons
        .filter((element) => {
          const descriptor = describeElement(element);
          const hasGraphic = element.querySelector('svg, img');
          const textLength = descriptor.length;
          return !!hasGraphic && textLength <= 24;
        })
        .sort((left, right) => {
          const leftRect = left.getBoundingClientRect();
          const rightRect = right.getBoundingClientRect();
          const leftDistance = composerRect ? Math.abs(leftRect.left - composerRect.left) : leftRect.left;
          const rightDistance = composerRect ? Math.abs(rightRect.left - composerRect.left) : rightRect.left;
          return leftDistance - rightDistance;
        });

      const iconOnlyButton = iconOnlyButtons[0] || null;

      return iconOnlyButton ? getClickableTarget(iconOnlyButton, composerRoot) : null;
    };

    const openUploadInput = async (): Promise<HTMLInputElement | null> => {
      const directInput = findUploadInput();
      if (directInput) {
        return directInput;
      }

      await waitFor(() => findComposerInput(), 12000, 150);

      clickElement(findAttachButtonNearComposer() || findClickableByTerms(config.attachTerms));
      const afterAttachClick = await waitFor(() => findUploadInput(), 1500, 100);
      if (afterAttachClick) {
        return afterAttachClick;
      }

      clickElement(findClickableByTerms(config.fileMenuTerms, getComposerRoot() || document) || findClickableByTerms(config.fileMenuTerms));
      return waitFor(() => findUploadInput(), 1800, 100);
    };

    const assignFile = (input: HTMLInputElement) => {
      const file = new File([attempt.content], attempt.fileName, {
        type: attempt.mimeType,
        lastModified: Date.now(),
      });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const getPageSnapshot = (): string =>
      collectDeepElements(document)
        .map((element) => describeElement(element))
        .join(' ');

    const countVerificationHits = (): number => {
      const snapshot = getPageSnapshot();
      return verificationTerms.reduce((count, term) => count + countOccurrences(snapshot, term), 0);
    };

    const getFailureMessage = (): string | null => {
      const snapshot = getPageSnapshot();
      const failureTerm = config.failureTerms.find((term) => snapshot.includes(normalizeText(term)));
      if (failureTerm) {
        return `${config.productName} rejected the uploaded file (${attempt.fileName}).`;
      }

      return null;
    };

    const getSignInMessage = (): string | null => {
      if (findComposerInput()) {
        return null;
      }

      const pathname = window.location.pathname.toLowerCase();
      if (/login|signin|signup|auth/.test(pathname)) {
        return `Please sign in to ${config.productName} before sending this page.`;
      }

      const snapshot = getPageSnapshot();
      const signInTerm = config.signInTerms.find((term) => snapshot.includes(normalizeText(term)));
      if (!signInTerm) {
        return null;
      }

      return `Please sign in to ${config.productName} before sending this page.`;
    };

    const waitForUploadOutcome = async (
      baselineVerificationHits: number,
      input: HTMLInputElement,
      timeoutMs: number
    ): Promise<UploadScriptResult> =>
      new Promise((resolve) => {
        const startedAt = Date.now();
        let settled = false;
        let intervalId = 0;
        let timeoutId = 0;
        let observer: MutationObserver | null = null;

        const finish = (result: UploadScriptResult) => {
          if (settled) {
            return;
          }

          settled = true;
          if (observer) {
            observer.disconnect();
          }
          if (intervalId) {
            window.clearInterval(intervalId);
          }
          if (timeoutId) {
            window.clearTimeout(timeoutId);
          }
          resolve(result);
        };

        const evaluate = () => {
          const signInMessage = getSignInMessage();
          if (signInMessage) {
            finish({ error: signInMessage, success: false, verified: false });
            return;
          }

          const failureMessage = getFailureMessage();
          if (failureMessage) {
            finish({ error: failureMessage, success: false, verified: false });
            return;
          }

          if (countVerificationHits() > baselineVerificationHits) {
            finish({ success: true, verified: true });
            return;
          }

          const assignedName = input.files?.[0]?.name;
          if (
            assignedName &&
            assignedName === attempt.fileName &&
            Date.now() - startedAt >= 1200
          ) {
            finish({ success: true, verified: false });
          }
        };

        observer = new MutationObserver(evaluate);
        observer.observe(document.body, {
          characterData: true,
          childList: true,
          subtree: true,
        });

        intervalId = window.setInterval(evaluate, 200);
        timeoutId = window.setTimeout(() => {
          finish({
            error: `${config.productName} did not confirm the uploaded file (${attempt.fileName}).`,
            success: false,
            verified: false,
          });
        }, timeoutMs);

        evaluate();
      });

    const input = await openUploadInput();
    if (!input) {
      throw new Error(
        getSignInMessage() ||
          `${config.productName} upload input was not found. Open ${config.productName} and confirm file uploads are available.`
      );
    }

    const baselineVerificationHits = countVerificationHits();
    assignFile(input);
    return waitForUploadOutcome(baselineVerificationHits, input, 9000);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `${config.productName} upload automation crashed: ${message}`,
    };
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
