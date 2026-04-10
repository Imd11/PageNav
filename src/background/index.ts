import type {
  MessageType,
  MessageResponse,
  PageNavSettings,
  TranscriptCueData,
  YouTubeTranscriptData,
} from '../shared/types';
import { storage } from '../shared/storage';
import { logger } from '../shared/log';

type CaptionTrack = {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
  vssId?: string;
};

type CaptionTrackPayload = {
  captionTracks?: CaptionTrack[];
};

const YOUTUBE_WATCH_ORIGIN = 'https://www.youtube.com';
const YOUTUBE_WATCH_HL = 'en';
const YOUTUBE_WATCH_GL = 'US';
const SUPADATA_TRANSCRIPT_ENDPOINT = 'https://api.supadata.ai/v1/transcript';
const YOUTUBE_PLAYER_ENDPOINT = `${YOUTUBE_WATCH_ORIGIN}/youtubei/v1/player`;
const YOUTUBE_TRANSCRIPT_ENDPOINT = `${YOUTUBE_WATCH_ORIGIN}/youtubei/v1/get_transcript`;
const YOUTUBE_CLIENT_VERSION_FALLBACK = '2.20250305.01.00';
const YOUTUBE_CLIENT_NAME_HEADER = '1';
const YOUTUBE_CLIENT_NAME = 'WEB';
const YOUTUBE_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36';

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
      const transcript = await fetchYouTubeTranscript(message.payload.videoId);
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

async function fetchYouTubeTranscript(videoId: string): Promise<YouTubeTranscriptData> {
  const settings = await storage.getSettings();
  if (settings.transcriptProvider === 'supadata' && settings.transcriptProviderApiKey.trim()) {
    return fetchSupadataTranscript(videoId, settings);
  }

  const watchUrl = `${YOUTUBE_WATCH_ORIGIN}/watch?v=${encodeURIComponent(videoId)}&hl=${YOUTUBE_WATCH_HL}&gl=${YOUTUBE_WATCH_GL}`;
  const watchHtml = await fetchText(watchUrl, {
    credentials: 'include',
    headers: {
      'accept-language': `${YOUTUBE_WATCH_HL}-${YOUTUBE_WATCH_GL},${YOUTUBE_WATCH_HL};q=0.9`,
      'user-agent': YOUTUBE_USER_AGENT,
    },
  });

  const transcriptParams = extractTranscriptParams(watchHtml);
  const apiKey = extractInnerTubeApiKey(watchHtml);
  const clientVersion = extractInnerTubeClientVersion(watchHtml) || YOUTUBE_CLIENT_VERSION_FALLBACK;
  const visitorData = extractVisitorData(watchHtml);
  const context = buildInnerTubeContext(clientVersion, visitorData);

  if (apiKey && transcriptParams) {
    try {
      const transcriptResponse = await fetchInnerTubeTranscript(
        apiKey,
        clientVersion,
        visitorData,
        context,
        transcriptParams
      );
      const cues = extractCuesFromTranscriptResponse(transcriptResponse);
      if (cues.length > 0) {
        return {
          cues,
          source: 'youtubei-transcript',
          diagnostics: [
            `transcript-params=${transcriptParams.slice(0, 16)}`,
            `client-version=${clientVersion}`,
            visitorData ? 'visitor-data=present' : 'visitor-data=missing',
            'provider=youtubei-transcript',
          ],
        };
      }
    } catch (error) {
      logger.debug('YouTube transcript endpoint fallback triggered', error);
    }
  }

  const watchTracks = extractCaptionTracksFromText(watchHtml);
  const directTrack = pickCaptionTrack(watchTracks);
  if (directTrack?.baseUrl) {
    const cues = await fetchTranscriptCues(directTrack.baseUrl);
    if (cues.length > 0) {
      return {
        cues,
        source: 'watch-html',
        diagnostics: [
          `caption-track=${directTrack.languageCode || directTrack.vssId || 'unknown'}`,
          'provider=watch-html',
        ],
      };
    }
  }

  if (!apiKey) {
    throw new Error('YouTube API key not found in watch HTML');
  }

  const playerResponse = await fetchInnerTubePlayer(videoId, apiKey, clientVersion);
  const youtubeiTracks =
    playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  const playerTrack = pickCaptionTrack(youtubeiTracks);
  if (!playerTrack?.baseUrl) {
    throw new Error('No caption track available from YouTube player response');
  }

  const cues = await fetchTranscriptCues(playerTrack.baseUrl);
  if (cues.length === 0) {
    throw new Error('No transcript cues available from YouTube caption track');
  }

  return {
    cues,
    source: 'youtubei-player',
    diagnostics: [
      `caption-track=${playerTrack.languageCode || playerTrack.vssId || 'unknown'}`,
      `client-version=${clientVersion}`,
      'provider=youtubei-player',
    ],
  };
}

async function fetchSupadataTranscript(
  videoId: string,
  settings: Pick<PageNavSettings, 'transcriptProviderApiKey'>
): Promise<YouTubeTranscriptData> {
  const apiKey = settings.transcriptProviderApiKey.trim();
  const url = new URL(SUPADATA_TRANSCRIPT_ENDPOINT);
  url.searchParams.set('url', `${YOUTUBE_WATCH_ORIGIN}/watch?v=${videoId}`);
  url.searchParams.set('mode', 'native');

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'x-api-key': apiKey,
    },
  });

  if (!response.ok) {
    throw new Error(`Supadata transcript request failed (${response.status} ${response.statusText})`);
  }

  const payload = (await response.json()) as {
    content?: Array<{ text?: string; offset?: number; duration?: number }>;
    lang?: string;
  };

  const cues = (payload.content || [])
    .map((item) => {
      const text = normalizeCueText(item.text || '');
      if (!text) {
        return null;
      }

      const startTime = Math.max(0, Number(item.offset || 0) / 1000);
      const duration = Math.max(0.1, Number(item.duration || 0) / 1000 || 3);
      return {
        startTime,
        endTime: startTime + duration,
        text,
      } satisfies TranscriptCueData;
    })
    .filter((cue): cue is TranscriptCueData => Boolean(cue));

  if (cues.length === 0) {
    throw new Error('Supadata transcript returned no cues');
  }

  return {
    cues,
    source: 'youtubei-transcript',
    diagnostics: [
      `provider=supadata`,
      `language=${payload.lang || 'unknown'}`,
      `cues=${cues.length}`,
    ],
  };
}

async function fetchText(url: string, init?: RequestInit): Promise<string> {
  const response = await fetch(url, {
    credentials: 'omit',
    ...init,
  });

  if (!response.ok) {
    throw new Error(`Fetch failed (${response.status} ${response.statusText})`);
  }

  return response.text();
}

async function fetchInnerTubePlayer(
  videoId: string,
  apiKey: string,
  clientVersion: string
): Promise<{
  captions?: { playerCaptionsTracklistRenderer?: CaptionTrackPayload };
}> {
  const response = await fetch(`${YOUTUBE_PLAYER_ENDPOINT}?prettyPrint=false&key=${apiKey}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'content-type': 'application/json',
      'x-youtube-client-name': YOUTUBE_CLIENT_NAME_HEADER,
      'x-youtube-client-version': clientVersion,
      'accept-language': `${YOUTUBE_WATCH_HL}-${YOUTUBE_WATCH_GL},${YOUTUBE_WATCH_HL};q=0.9`,
    },
    body: JSON.stringify({
      videoId,
      context: {
        client: {
          clientName: YOUTUBE_CLIENT_NAME,
          clientVersion,
          hl: YOUTUBE_WATCH_HL,
          gl: YOUTUBE_WATCH_GL,
        },
      },
      playbackContext: {
        contentPlaybackContext: {
          html5Preference: 'HTML5_PREF_WANTS',
        },
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`YouTube player request failed (${response.status} ${response.statusText})`);
  }

  return (await response.json()) as {
    captions?: { playerCaptionsTracklistRenderer?: CaptionTrackPayload };
  };
}

async function fetchInnerTubeTranscript(
  apiKey: string,
  clientVersion: string,
  visitorData: string | null,
  context: Record<string, unknown>,
  params: string
): Promise<unknown> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-youtube-client-name': YOUTUBE_CLIENT_NAME_HEADER,
    'x-youtube-client-version': clientVersion,
    'accept-language': `${YOUTUBE_WATCH_HL}-${YOUTUBE_WATCH_GL},${YOUTUBE_WATCH_HL};q=0.9`,
  };

  if (visitorData) {
    headers['x-goog-visitor-id'] = visitorData;
  }

  const response = await fetch(`${YOUTUBE_TRANSCRIPT_ENDPOINT}?prettyPrint=false&key=${apiKey}`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({
      context,
      params,
    }),
  });

  if (!response.ok) {
    throw new Error(
      `YouTube transcript request failed (${response.status} ${response.statusText})`
    );
  }

  return response.json();
}

function parseJsonSafe<T>(value: string | null | undefined): T | null {
  if (!value) {
    return null;
  }

  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function extractBalancedObjectAfterMarker(
  content: string,
  marker: string,
  openingChar = '{',
  closingChar = '}'
): string | null {
  const markerIndex = content.indexOf(marker);
  if (markerIndex === -1) {
    return null;
  }

  const startIndex = content.indexOf(openingChar, markerIndex + marker.length);
  if (startIndex === -1) {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escapeNext = false;

  for (let index = startIndex; index < content.length; index += 1) {
    const char = content[index];

    if (escapeNext) {
      escapeNext = false;
      continue;
    }

    if (char === '\\') {
      escapeNext = true;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (inString) {
      continue;
    }

    if (char === openingChar) {
      depth += 1;
    } else if (char === closingChar) {
      depth -= 1;
      if (depth === 0) {
        return content.slice(startIndex, index + 1);
      }
    }
  }

  return null;
}

function extractCaptionTracksFromText(content: string): CaptionTrack[] {
  if (
    !content.includes('captionTracks') ||
    !content.includes('playerCaptionsTracklistRenderer')
  ) {
    return [];
  }

  const assignmentObject = extractBalancedObjectAfterMarker(content, 'ytInitialPlayerResponse =');
  if (assignmentObject) {
    const parsed = parseJsonSafe<{
      captions?: { playerCaptionsTracklistRenderer?: CaptionTrackPayload };
    }>(assignmentObject);
    const tracks = parsed?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (tracks?.length) {
      return tracks;
    }
  }

  const rawTracklistObject = extractBalancedObjectAfterMarker(
    content,
    '"playerCaptionsTracklistRenderer":'
  );
  if (rawTracklistObject) {
    const wrapped = parseJsonSafe<{
      playerCaptionsTracklistRenderer?: CaptionTrackPayload;
    }>(`{"playerCaptionsTracklistRenderer":${rawTracklistObject}}`);
    const tracks = wrapped?.playerCaptionsTracklistRenderer?.captionTracks;
    if (tracks?.length) {
      return tracks;
    }
  }

  const captionsObject = extractBalancedObjectAfterMarker(content, '"captions":');
  if (captionsObject && captionsObject.includes('playerCaptionsTracklistRenderer')) {
    const wrapped = parseJsonSafe<{
      captions?: { playerCaptionsTracklistRenderer?: CaptionTrackPayload };
    }>(`{"captions":${captionsObject}}`);
    const tracks = wrapped?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (tracks?.length) {
      return tracks;
    }
  }

  return [];
}

function extractInnerTubeApiKey(content: string): string | null {
  return (
    content.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1] ||
    content.match(/innertubeApiKey["']?\s*:\s*["']([^"']+)["']/)?.[1] ||
    null
  );
}

function extractInnerTubeClientVersion(content: string): string | null {
  return (
    content.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] ||
    content.match(/innertubeClientVersion["']?\s*:\s*["']([^"']+)["']/)?.[1] ||
    null
  );
}

function extractTranscriptParams(content: string): string | null {
  return (
    content.match(/"getTranscriptEndpoint":\{"params":"([^"]+)"/)?.[1] ||
    content.match(/"getTranscriptEndpoint".{0,200}?"params":"([^"]+)"/)?.[1] ||
    null
  );
}

function extractVisitorData(content: string): string | null {
  return (
    content.match(/"VISITOR_DATA":"([^"]+)"/)?.[1] ||
    content.match(/"visitorData":"([^"]+)"/)?.[1] ||
    content.match(/visitorData["']?\s*:\s*["']([^"']+)["']/)?.[1] ||
    null
  );
}

function buildInnerTubeContext(
  clientVersion: string,
  visitorData: string | null
): Record<string, unknown> {
  return {
    client: {
      clientName: YOUTUBE_CLIENT_NAME,
      clientVersion,
      hl: YOUTUBE_WATCH_HL,
      gl: YOUTUBE_WATCH_GL,
      ...(visitorData ? { visitorData } : {}),
    },
  };
}

function pickCaptionTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  if (tracks.length === 0) {
    return null;
  }

  return (
    tracks.find((track) => track.baseUrl && track.kind !== 'asr') ||
    tracks.find((track) => track.baseUrl) ||
    null
  );
}

async function fetchTranscriptCues(baseUrl: string): Promise<TranscriptCueData[]> {
  try {
    return await fetchJsonTranscript(baseUrl);
  } catch {
    return fetchXmlTranscript(baseUrl);
  }
}

function buildJsonTrackUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  url.searchParams.set('fmt', 'json3');
  return url.toString();
}

async function fetchJsonTranscript(baseUrl: string): Promise<TranscriptCueData[]> {
  const text = await fetchText(buildJsonTrackUrl(baseUrl), {
    credentials: 'include',
    headers: {
      'accept-language': `${YOUTUBE_WATCH_HL}-${YOUTUBE_WATCH_GL},${YOUTUBE_WATCH_HL};q=0.9`,
    },
  });
  const payload = JSON.parse(text) as {
    events?: Array<{
      tStartMs?: number;
      dDurationMs?: number;
      segs?: Array<{ utf8?: string }>;
    }>;
  };

  const cues = (payload.events || [])
    .map((event) => {
      const textValue = normalizeCueText(
        (event.segs || []).map((segment) => segment.utf8 || '').join('')
      );
      if (!textValue) {
        return null;
      }

      const startTime = Math.max(0, (event.tStartMs || 0) / 1000);
      const duration = Math.max(0.1, (event.dDurationMs || 0) / 1000);
      return {
        startTime,
        endTime: startTime + duration,
        text: textValue,
      } satisfies TranscriptCueData;
    })
    .filter((cue): cue is TranscriptCueData => Boolean(cue));

  if (cues.length === 0) {
    throw new Error('No JSON transcript cues found');
  }

  return cues;
}

async function fetchXmlTranscript(baseUrl: string): Promise<TranscriptCueData[]> {
  const text = await fetchText(baseUrl, {
    credentials: 'include',
    headers: {
      'accept-language': `${YOUTUBE_WATCH_HL}-${YOUTUBE_WATCH_GL},${YOUTUBE_WATCH_HL};q=0.9`,
    },
  });
  const matches = Array.from(text.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g));
  const cues = matches
    .map((match) => {
      const attributes = match[1] || '';
      const rawText = match[2] || '';
      const startTime = Number.parseFloat(attributes.match(/\bstart="([^"]+)"/)?.[1] || '0');
      const duration = Number.parseFloat(attributes.match(/\bdur="([^"]+)"/)?.[1] || '0');
      const cueText = normalizeCueText(decodeXmlEntities(rawText));

      if (!cueText) {
        return null;
      }

      return {
        startTime: Number.isFinite(startTime) ? startTime : 0,
        endTime:
          (Number.isFinite(startTime) ? startTime : 0) +
          (Number.isFinite(duration) && duration > 0 ? duration : 0.1),
        text: cueText,
      } satisfies TranscriptCueData;
    })
    .filter((cue): cue is TranscriptCueData => Boolean(cue));

  if (cues.length === 0) {
    throw new Error('No XML transcript cues found');
  }

  return cues;
}

function normalizeCueText(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\u00a0/g, ' ').trim();
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number.parseInt(code, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
}

function extractCuesFromTranscriptResponse(payload: unknown): TranscriptCueData[] {
  const cueGroups =
    readPath(payload, [
      'actions',
      0,
      'updateEngagementPanelAction',
      'content',
      'transcriptRenderer',
      'content',
      'transcriptSearchPanelRenderer',
      'body',
      'transcriptSegmentListRenderer',
      'initialSegments',
    ]) ||
    readPath(payload, [
      'actions',
      0,
      'updateEngagementPanelAction',
      'content',
      'continuationItemRenderer',
      'continuationEndpoint',
      'getTranscriptEndpoint',
      'transcriptRenderer',
    ]) ||
    [];

  if (!Array.isArray(cueGroups)) {
    return [];
  }

  const cues = cueGroups
    .flatMap((group) => {
      const cueGroup = readPath(group, ['transcriptSectionHeaderRenderer'])
        ? []
        : readPath(group, ['transcriptSegmentRenderer'])
          ? [readPath(group, ['transcriptSegmentRenderer'])]
          : readPath(group, ['transcriptCueGroupRenderer', 'cues']) || [];

      if (!Array.isArray(cueGroup)) {
        return [];
      }

      return cueGroup
        .map((cue) => {
          const renderer =
            readPath(cue, ['transcriptCueRenderer']) ||
            readPath(cue, ['transcriptSegmentRenderer']) ||
            cue;
          const text =
            extractText(readPath(renderer, ['cue'])) ||
            extractText(readPath(renderer, ['snippet'])) ||
            extractText(readPath(renderer, ['text'])) ||
            '';
          const startTimeMs =
            Number.parseInt(String(readPath(renderer, ['startOffsetMs']) || '0'), 10) || 0;
          const durationMs =
            Number.parseInt(String(readPath(renderer, ['durationMs']) || '0'), 10) || 0;

          const normalizedText = normalizeCueText(text);
          if (!normalizedText) {
            return null;
          }

          const startTime = Math.max(0, startTimeMs / 1000);
          const duration = Math.max(0.1, durationMs / 1000 || 3);

          return {
            startTime,
            endTime: startTime + duration,
            text: normalizedText,
          } satisfies TranscriptCueData;
        })
        .filter((cue): cue is TranscriptCueData => Boolean(cue));
    })
    .sort((left, right) => left.startTime - right.startTime);

  return cues;
}

function readPath(value: unknown, path: Array<string | number>): any {
  return path.reduce<any>((current, key) => {
    if (current == null) {
      return undefined;
    }

    return current[key as keyof typeof current];
  }, value);
}

function extractText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }

  if (!value || typeof value !== 'object') {
    return '';
  }

  const simpleText = readPath(value, ['simpleText']);
  if (typeof simpleText === 'string') {
    return simpleText;
  }

  const runs = readPath(value, ['runs']);
  if (!Array.isArray(runs)) {
    return '';
  }

  return runs
    .map((run) => (typeof run?.text === 'string' ? run.text : ''))
    .join('');
}
