import { pageNav } from './runtime/bootstrap';
import { logger } from '../shared/log';
import { STORAGE_KEYS } from '../shared/constants';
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
