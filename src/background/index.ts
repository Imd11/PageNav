import type {
  MessageType,
  MessageResponse,
  TranscriptCueData,
  YouTubeTranscriptData,
} from '../shared/types';
import { logger } from '../shared/log';
import { storage } from '../shared/storage';

const DEFAULT_TRANSCRIPT_SERVICE_BASE_URL = 'https://pagenav-transcript-relay.vercel.app';
const TRANSCRIPT_SERVICE_BASE_URL =
  import.meta.env.VITE_TRANSCRIPT_API_BASE_URL?.trim() || DEFAULT_TRANSCRIPT_SERVICE_BASE_URL;

chrome.runtime.onInstalled.addListener((details) => {
  logger.info('Extension installed:', details.reason);
});

chrome.commands.onCommand.addListener((command) => {
  void handleCommand(command).catch((error) => {
    logger.error('Command handling error:', error);
  });
});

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
    return true;
  }
);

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

    case 'FETCH_TEXT': {
      const response = await fetch(message.payload.url, {
        method: 'GET',
        credentials: 'omit',
      });

      if (!response.ok) {
        throw new Error(`Fetch failed (${response.status} ${response.statusText})`);
      }

      const text = await response.text();
      return { success: true, data: { text } };
    }

    case 'GET_YOUTUBE_TRANSCRIPT': {
      const transcript = await fetchYouTubeTranscript(
        message.payload.videoId,
        message.payload.preferredLanguage
      );
      return { success: true, data: transcript };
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

async function fetchYouTubeTranscript(
  videoId: string,
  preferredLanguage?: string
): Promise<YouTubeTranscriptData> {
  if (!TRANSCRIPT_SERVICE_BASE_URL) {
    throw new Error('transcript-service-not-configured');
  }

  return fetchRelayTranscript(videoId, preferredLanguage);
}

async function fetchRelayTranscript(
  videoId: string,
  preferredLanguage?: string
): Promise<YouTubeTranscriptData> {
  const baseUrl = TRANSCRIPT_SERVICE_BASE_URL.replace(/\/+$/, '');
  const url = new URL(`${baseUrl}/api/transcript`);
  url.searchParams.set('videoId', videoId);
  if (preferredLanguage) {
    url.searchParams.set('lang', preferredLanguage);
  }

  const response = await fetch(url.toString(), {
    method: 'GET',
  });

  if (!response.ok) {
    let message = `Transcript service request failed (${response.status} ${response.statusText})`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) {
        message = payload.error;
      }
    } catch {
      // Keep the default message when the relay does not return JSON.
    }
    throw new Error(message);
  }

  const payload = (await response.json()) as {
    transcript?: Array<{ text?: string; start?: number; duration?: number }>;
    language?: string;
    availableLanguages?: string[];
    source?: string;
  };

  const cues = (payload.transcript || [])
    .map((item) => {
      const text = normalizeCueText(item.text || '');
      if (!text) {
        return null;
      }

      const startTime = Math.max(0, Number(item.start || 0));
      const duration = Math.max(0.1, Number(item.duration || 0) || 3);
      return {
        startTime,
        endTime: startTime + duration,
        text,
      } satisfies TranscriptCueData;
    })
    .filter((cue): cue is TranscriptCueData => Boolean(cue));

  if (cues.length === 0) {
    throw new Error('Transcript service returned no cues');
  }

  return {
    cues,
    source: 'transcript-service',
    language: payload.language,
    availableLanguages: payload.availableLanguages,
    diagnostics: [
      `provider=transcript-service`,
      `upstream=${payload.source || 'unknown'}`,
      `language=${payload.language || 'unknown'}`,
      `cues=${cues.length}`,
    ],
  };
}

function normalizeCueText(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\u00a0/g, ' ').trim();
}
