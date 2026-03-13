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

chrome.commands.onCommand.addListener((command) => {
  void handleCommand(command).catch((error) => {
    logger.error('Command handling error:', error);
  });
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

    case 'DOWNLOAD_MARKDOWN': {
      await downloadMarkdownFile(message.payload.markdown, message.payload.fileName);
      return { success: true };
    }

    default:
      return { success: false, error: 'Unknown message type' };
  }
}

async function handleCommand(command: string): Promise<void> {
  switch (command) {
    case 'toggle-outline-panel':
      await sendMessageToActiveTab({ type: 'TOGGLE_OUTLINE_PANEL' });
      break;
    default:
      logger.debug(`Unhandled command: ${command}`);
  }
}

async function sendMessageToActiveTab(message: MessageType): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    logger.debug('No active tab available for command message');
    return;
  }

  try {
    await chrome.tabs.sendMessage(tab.id, message);
  } catch (error) {
    logger.debug('Unable to reach active tab for command message', error);
  }
}

logger.info('Background service worker started');

async function downloadMarkdownFile(markdown: string, fileName: string): Promise<void> {
  const url = `data:text/markdown;charset=utf-8,${encodeURIComponent(markdown)}`;

  await chrome.downloads.download({
    url,
    filename: fileName,
    saveAs: false,
    conflictAction: 'uniquify',
  });
}
