import type { MessageType, MessageResponse } from '../shared/types';
import { storage } from '../shared/storage';
import { logger } from '../shared/log';

/**
 * Background Service Worker
 * 处理安装事件、消息转发、配置管理
 */

// 安装事件
chrome.runtime.onInstalled.addListener((details) => {
  logger.info('Extension installed:', details.reason);
});

// 消息处理
chrome.runtime.onMessage.addListener(
  (
    message: MessageType,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response: MessageResponse) => void
  ) => {
    handleMessage(message)
      .then((response) => sendResponse(response))
      .catch((error) => {
        logger.error('Message handling error:', error);
        sendResponse({ success: false, error: String(error) });
      });
    return true; // 异步响应
  }
);

/**
 * 处理消息
 */
async function handleMessage(message: MessageType): Promise<MessageResponse> {
  switch (message.type) {
    case 'GET_SETTINGS': {
      const settings = await storage.getSettings();
      return { success: true, data: settings };
    }

    case 'SET_SETTINGS': {
      await storage.setSettings(message.payload);
      return { success: true };
    }

    case 'GET_SITE_SETTINGS': {
      const siteSettings = await storage.getSiteSettings(message.payload.domain);
      return { success: true, data: siteSettings };
    }

    case 'SET_SITE_SETTINGS': {
      const { domain, ...settings } = message.payload;
      await storage.setSiteSettings(domain, settings);
      return { success: true };
    }

    default:
      return { success: false, error: 'Unknown message type' };
  }
}

logger.info('Background service worker started');
