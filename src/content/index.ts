import { pageNav } from './runtime/bootstrap';
import { logger } from '../shared/log';
import { LANDING_PAGE_ORIGINS, STORAGE_KEYS } from '../shared/constants';
import type { MessageType } from '../shared/types';

// 等待 DOM 加载完成后初始化
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    void safeInit();
  });
} else {
  // DOM 已经加载完成
  void safeInit();
}

chrome.runtime.onMessage.addListener((message: MessageType, _sender, sendResponse) => {
  void handleMessage(message)
    .then((response) => sendResponse(response))
    .catch((error) => {
      logger.error('Content message handling error:', error);
      sendResponse({ success: false, error: String(error) });
    });

  return true;
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') {
    return;
  }

  if (changes[STORAGE_KEYS.SETTINGS] || changes[STORAGE_KEYS.SITE_SETTINGS]) {
    void pageNav.syncState();
  }
});

window.addEventListener('message', (event: MessageEvent) => {
  const isLandingPage = LANDING_PAGE_ORIGINS.includes(window.location.origin);
  if (!isLandingPage || !LANDING_PAGE_ORIGINS.includes(event.origin)) {
    return;
  }

  if (event.source !== window || !event.data || typeof event.data !== 'object') {
    return;
  }

  const payload = event.data as
    | {
        source?: string;
        type?: string;
        accessToken?: string;
        refreshToken?: string | null;
        expiresAt?: number | null;
        userId?: string | null;
      }
    | undefined;

  if (payload?.source !== 'pagenav-web') {
    return;
  }

  if (payload.type === 'PAGENAV_SYNC_ACCOUNT' && payload.accessToken) {
    void chrome.runtime
      .sendMessage({
        type: 'SYNC_ACCOUNT_FROM_WEB_SESSION',
        payload: {
          accessToken: payload.accessToken,
          refreshToken: payload.refreshToken ?? null,
          expiresAt: payload.expiresAt ?? null,
          userId: payload.userId ?? null,
        },
      } satisfies MessageType)
      .catch((error) => {
        logger.error('Failed to sync account from landing page:', error);
      });
    return;
  }

  if (payload.type === 'PAGENAV_CLEAR_ACCOUNT') {
    void chrome.runtime
      .sendMessage({ type: 'CLEAR_ACCOUNT_STATE' } satisfies MessageType)
      .catch((error) => {
        logger.error('Failed to clear account from landing page:', error);
      });
  }
});

async function handleMessage(message: MessageType): Promise<unknown> {
  switch (message.type) {
    case 'GET_HEADING_COUNT':
      return { count: pageNav.getHeadingCount() };
    case 'REFRESH_OUTLINE':
      pageNav.refresh();
      return { success: true };
    case 'TOGGLE_OUTLINE_PANEL':
      return { success: pageNav.toggleOutlinePanel({ showFeedback: true }) };
    default:
      return { success: false, error: 'Unsupported message type' };
  }
}

// `unload` 在部分站点会被 Permissions Policy 禁用，`pagehide` 足够覆盖清理时机。
window.addEventListener('pagehide', () => {
  pageNav.destroy();
});

logger.info('PageNav content script loaded');

async function safeInit(): Promise<void> {
  try {
    await pageNav.init();
  } catch (error) {
    logger.error('PageNav init failed:', error);
  }
}
