import { safeRuntimeSendMessage, withTimeout } from '../../shared/extension-context';
import {
  buildTranscriptCaptionTrackSelections,
  normalizeTranscriptLanguageTag,
  selectBestTranscriptLanguageCandidate,
  shouldReloadTranscriptForLanguage,
  transcriptLanguagesCompatible,
  type TranscriptCaptionTrackSelection,
} from '../../shared/transcript-language';
import type {
  OutlineAnalysisResult,
  OutlineItem,
  TranscriptCueData,
  YouTubeTranscriptData,
} from '../../shared/types';

type TranscriptCue = {
  startTime: number;
  endTime: number;
  text: string;
};

type CaptionTrack = {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
  name?: { simpleText?: string };
  vssId?: string;
};

type CaptionTrackPayload = {
  captionTracks?: CaptionTrack[];
};

const MAX_BLOCK_DURATION = 18;
const TARGET_BLOCK_DURATION = 12;
const MAX_BLOCK_TEXT_LENGTH = 110;
const LARGE_GAP_SECONDS = 1.6;
const TRANSCRIPT_MESSAGE_TIMEOUT_MS = 4000;
const TRANSCRIPT_PROVIDER_TIMEOUT_MS = 8000;
const TRANSCRIPT_RETRY_DELAY_MS = 1200;
const TRANSCRIPT_DOM_LOAD_TIMEOUT_MS = 5000;
const TRANSCRIPT_DOM_POLL_INTERVAL_MS = 250;
const TRANSCRIPT_CONTEXT_READY_TIMEOUT_MS = 2500;
const TRANSCRIPT_CONTEXT_READY_POLL_INTERVAL_MS = 150;
const MAX_TRANSCRIPT_LOAD_ATTEMPTS = 3;
type TranscriptStatus = 'idle' | 'loading' | 'ready' | 'unavailable';
type TranscriptSource = 'dom-panel' | 'caption-track';
type TranscriptLoadCandidate = {
  items: OutlineItem[];
  source: TranscriptSource;
  detail: string;
  language: string | null;
  fallbackLanguage?: string | null;
  availableLanguages: string[];
  translated: boolean;
};

const TRANSCRIPT_PANEL_SELECTORS = [
  'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]',
  'ytd-engagement-panel-section-list-renderer[target-id*="transcript"]',
  'ytd-transcript-renderer',
  'ytd-transcript-search-panel-renderer',
  '#segments-container',
  'ytd-transcript-segment-list-renderer',
];

const TRANSCRIPT_OPEN_TRIGGER_SELECTORS = [
  'ytd-video-description-transcript-section-renderer button',
  'ytd-video-description-transcript-section-renderer [role="button"]',
  'ytd-video-description-transcript-section-renderer',
  'ytd-watch-metadata ytd-video-description-transcript-section-renderer button',
  'ytd-watch-metadata ytd-video-description-transcript-section-renderer',
];

const TRANSCRIPT_TRIGGER_KEYWORDS = [
  'transcript',
  'show transcript',
  'open transcript',
  'view transcript',
  '文字稿',
  '显示文字稿',
  '显示字幕文本',
  '字幕文本',
  '转录',
];

const MORE_ACTIONS_KEYWORDS = ['more actions', 'more', '更多操作', '更多', '操作'];

function isYouTubeWatchPage(): boolean {
  const host = window.location.hostname.toLowerCase();
  if (!['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(host)) {
    return false;
  }

  return window.location.pathname === '/watch' && Boolean(getCurrentVideoId());
}

function getCurrentVideoId(): string | null {
  const videoId = new URLSearchParams(window.location.search).get('v');
  return videoId?.trim() || null;
}

function normalizePreferredLanguage(language: string | null | undefined): string | null {
  return normalizeTranscriptLanguageTag(language);
}

function getVideoTitle(): string {
  const metaTitle = document
    .querySelector('meta[property="og:title"]')
    ?.getAttribute('content')
    ?.trim();
  if (metaTitle) {
    return metaTitle;
  }

  const title = document.title.replace(/\s*-\s*YouTube$/i, '').trim();
  return title || 'Transcript';
}

function hasUsableVideoTitle(): boolean {
  const title = getVideoTitle();
  return title !== 'YouTube' && title !== 'Transcript';
}

function decodeXmlText(text: string): string {
  const doc = new DOMParser().parseFromString(`<body>${text}</body>`, 'text/html');
  return doc.body.textContent?.trim() || '';
}

function normalizeCueText(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\u00a0/g, ' ').trim();
}

function formatTimestamp(seconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainder = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
  }

  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function parseTimestampToSeconds(label: string): number | null {
  const normalized = label.trim();
  if (!normalized) {
    return null;
  }

  const parts = normalized.split(':').map((part) => Number.parseInt(part.trim(), 10));
  if (parts.some((part) => !Number.isFinite(part) || part < 0)) {
    return null;
  }

  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }

  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }

  if (parts.length === 1) {
    return parts[0];
  }

  return null;
}

function createSyntheticAnchor(index: number): string {
  return `pn-transcript-${index}`;
}

function isElementVisible(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) {
    return false;
  }

  const style = window.getComputedStyle(element);
  return (
    style.display !== 'none' &&
    style.visibility !== 'hidden' &&
    style.opacity !== '0' &&
    element.getBoundingClientRect().height > 0 &&
    element.getBoundingClientRect().width > 0
  );
}

function normalizeLabel(value: string | null | undefined): string {
  return (value || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function elementTextMatchesKeywords(element: Element, keywords: string[]): boolean {
  const haystacks = [
    element.textContent,
    element.getAttribute('aria-label'),
    element.getAttribute('title'),
    element.getAttribute('aria-description'),
  ]
    .map((value) => normalizeLabel(value))
    .filter(Boolean);

  return keywords.some((keyword) => {
    const needle = normalizeLabel(keyword);
    return haystacks.some((haystack) => haystack.includes(needle));
  });
}

function collectClickableCandidates(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      [
        'button',
        '[role="button"]',
        'tp-yt-paper-item',
        'ytd-menu-service-item-renderer',
        'yt-formatted-string',
      ].join(', ')
    )
  ).filter((candidate) => isElementVisible(candidate));
}

function shouldFlushBlock(
  currentText: string,
  currentStart: number,
  nextCue: TranscriptCue,
  gap: number
): boolean {
  if (!currentText) {
    return false;
  }

  const currentDuration = nextCue.endTime - currentStart;
  const endsSentence = /[.!?。！？]$/.test(currentText);

  if (gap >= LARGE_GAP_SECONDS && currentDuration >= 4) {
    return true;
  }

  if (currentDuration >= MAX_BLOCK_DURATION) {
    return true;
  }

  if (currentText.length >= MAX_BLOCK_TEXT_LENGTH) {
    return true;
  }

  if (endsSentence && currentDuration >= 5) {
    return true;
  }

  return currentDuration >= TARGET_BLOCK_DURATION && currentText.length >= 56;
}

function buildTranscriptBlocks(cues: TranscriptCue[]): OutlineItem[] {
  const items: OutlineItem[] = [];
  let blockText = '';
  let blockStart = 0;
  let blockEnd = 0;

  const flush = () => {
    const text = normalizeCueText(blockText);
    if (!text) {
      blockText = '';
      blockStart = 0;
      blockEnd = 0;
      return;
    }

    const index = items.length;
    items.push({
      id: `transcript-${index}`,
      text,
      level: 1,
      anchorId: createSyntheticAnchor(index),
      index,
      startTime: blockStart,
      endTime: Math.max(blockEnd, blockStart + 0.1),
      timestampLabel: formatTimestamp(blockStart),
    });

    blockText = '';
    blockStart = 0;
    blockEnd = 0;
  };

  cues.forEach((cue, index) => {
    if (!blockText) {
      blockText = cue.text;
      blockStart = cue.startTime;
      blockEnd = cue.endTime;
      return;
    }

    const gap = Math.max(0, cue.startTime - blockEnd);
    const nextText = normalizeCueText(`${blockText} ${cue.text}`);
    const nextCue: TranscriptCue = {
      ...cue,
      text: nextText,
    };

    if (shouldFlushBlock(blockText, blockStart, nextCue, gap)) {
      flush();
      blockText = cue.text;
      blockStart = cue.startTime;
      blockEnd = cue.endTime;
      return;
    }

    blockText = nextText;
    blockEnd = cue.endTime;

    if (index === cues.length - 1) {
      flush();
    }
  });

  if (blockText) {
    flush();
  }

  return items;
}

function findVisibleTranscriptPanel(): Element | null {
  for (const selector of TRANSCRIPT_PANEL_SELECTORS) {
    const candidates = Array.from(document.querySelectorAll(selector));
    const visible = candidates.find((candidate) => {
      if (
        candidate.matches(
          'ytd-transcript-segment-list-renderer, ytd-transcript-renderer, ytd-transcript-search-panel-renderer, #segments-container'
        )
      ) {
        return candidate.querySelector('ytd-transcript-segment-renderer, .cue-group');
      }

      if (!isElementVisible(candidate)) {
        return false;
      }

      return candidate.querySelector(
        'ytd-transcript-segment-renderer, ytd-transcript-segment-list-renderer, .cue-group'
      );
    });

    if (visible) {
      return visible;
    }
  }

  return null;
}

function parseModernDomTranscript(panelRoot: ParentNode): TranscriptCue[] {
  const segments = Array.from(panelRoot.querySelectorAll('ytd-transcript-segment-renderer'));
  if (segments.length === 0) {
    return [];
  }

  const cues = segments
    .map((segment, index) => {
      const timestampText = normalizeCueText(
        segment.querySelector('.segment-timestamp')?.textContent || ''
      );
      const text = normalizeCueText(segment.querySelector('.segment-text')?.textContent || '');
      const startTime = parseTimestampToSeconds(timestampText);

      if (!text || startTime === null) {
        return null;
      }

      return {
        startTime,
        endTime: startTime + 3,
        text,
        index,
      };
    })
    .filter(
      (cue): cue is TranscriptCue & { index: number } => Boolean(cue && Number.isFinite(cue.startTime))
    )
    .map((cue, index, list) => ({
      startTime: cue.startTime,
      endTime: list[index + 1]?.startTime ?? cue.startTime + 3,
      text: cue.text,
    }));

  return cues;
}

function parseLegacyDomTranscript(panelRoot: ParentNode): TranscriptCue[] {
  const cueGroups = Array.from(panelRoot.querySelectorAll('.cue-group'));
  if (cueGroups.length === 0) {
    return [];
  }

  const cues = cueGroups
    .flatMap((group) => {
      const timestampText = normalizeCueText(
        group.querySelector('.cue-group-start-offset')?.textContent || ''
      );
      const startTime = parseTimestampToSeconds(timestampText);
      if (startTime === null) {
        return [];
      }

      return Array.from(group.querySelectorAll('.cue'))
        .map((cue) => normalizeCueText(cue.textContent || ''))
        .filter(Boolean)
        .map((text) => ({
          startTime,
          endTime: startTime + 3,
          text,
        }));
    })
    .map((cue, index, list) => ({
      startTime: cue.startTime,
      endTime: list[index + 1]?.startTime ?? cue.startTime + 3,
      text: cue.text,
    }));

  return cues;
}

function readTranscriptCuesFromDom(): TranscriptCue[] {
  const panel = findVisibleTranscriptPanel();
  if (!panel) {
    return [];
  }

  const modernCues = parseModernDomTranscript(panel);
  if (modernCues.length > 0) {
    return modernCues;
  }

  return parseLegacyDomTranscript(panel);
}

async function clickTranscriptOpenTrigger(): Promise<boolean> {
  for (const selector of TRANSCRIPT_OPEN_TRIGGER_SELECTORS) {
    const trigger = Array.from(document.querySelectorAll(selector)).find((candidate) =>
      isElementVisible(candidate)
    );
    if (trigger instanceof HTMLElement) {
      trigger.click();
      return true;
    }
  }

  const directMatch = collectClickableCandidates().find((candidate) =>
    elementTextMatchesKeywords(candidate, TRANSCRIPT_TRIGGER_KEYWORDS)
  );
  if (directMatch) {
    directMatch.click();
    return true;
  }

  const moreActions = collectClickableCandidates().find((candidate) =>
    elementTextMatchesKeywords(candidate, MORE_ACTIONS_KEYWORDS)
  );
  if (moreActions) {
    moreActions.click();
    const deadline = Date.now() + 1500;

    while (Date.now() < deadline) {
      await wait(100);
      const menuMatch = collectClickableCandidates().find((candidate) =>
        elementTextMatchesKeywords(candidate, TRANSCRIPT_TRIGGER_KEYWORDS)
      );
      if (menuMatch) {
        menuMatch.click();
        return true;
      }
    }
  }

  return false;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function readTranscriptCuesFromDomWithPanelOpen(): Promise<TranscriptCue[]> {
  const immediateCues = readTranscriptCuesFromDom();
  if (immediateCues.length > 0) {
    return immediateCues;
  }

  await clickTranscriptOpenTrigger();
  const deadline = Date.now() + TRANSCRIPT_DOM_LOAD_TIMEOUT_MS;

  while (Date.now() < deadline) {
    await wait(TRANSCRIPT_DOM_POLL_INTERVAL_MS);
    const cues = readTranscriptCuesFromDom();
    if (cues.length > 0) {
      return cues;
    }
  }

  return [];
}

async function fetchText(url: string): Promise<string> {
  const response = await withTimeout(
    safeRuntimeSendMessage<{
      success?: boolean;
      data?: { text?: string };
      error?: string;
    }>({
      type: 'FETCH_TEXT',
      payload: { url },
    }),
    TRANSCRIPT_MESSAGE_TIMEOUT_MS,
    'Transcript request timed out'
  );

  if (!response?.success || typeof response.data?.text !== 'string') {
    throw new Error(response?.error || 'Failed to fetch transcript text');
  }

  return response.data.text;
}

async function fetchTranscriptFromProvider(
  videoId: string,
  preferredLanguage?: string
): Promise<YouTubeTranscriptData> {
  const response = await withTimeout(
    safeRuntimeSendMessage<{
      success?: boolean;
      data?: YouTubeTranscriptData;
      error?: string;
    }>({
      type: 'GET_YOUTUBE_TRANSCRIPT',
      payload: { videoId, preferredLanguage },
    }),
    TRANSCRIPT_PROVIDER_TIMEOUT_MS,
    'Transcript provider request timed out'
  );

  if (!response?.success || !response.data) {
    throw new Error(response?.error || 'Failed to fetch YouTube transcript');
  }

  return response.data;
}

function buildJsonTrackUrl(baseUrl: string, targetLanguage?: string | null): string {
  const url = new URL(baseUrl);
  url.searchParams.set('fmt', 'json3');
  if (targetLanguage) {
    url.searchParams.set('tlang', targetLanguage);
  }
  return url.toString();
}

async function fetchJsonTranscript(
  baseUrl: string,
  targetLanguage?: string | null
): Promise<TranscriptCue[]> {
  const text = await fetchText(buildJsonTrackUrl(baseUrl, targetLanguage));
  const payload = JSON.parse(text) as {
    events?: Array<{
      tStartMs?: number;
      dDurationMs?: number;
      segs?: Array<{ utf8?: string }>;
    }>;
  };

  const cues = (payload.events || [])
    .map((event) => {
      const text = normalizeCueText(
        (event.segs || []).map((segment) => segment.utf8 || '').join('')
      );
      if (!text) {
        return null;
      }

      const startTime = Math.max(0, (event.tStartMs || 0) / 1000);
      const duration = Math.max(0.1, (event.dDurationMs || 0) / 1000);

      return {
        startTime,
        endTime: startTime + duration,
        text,
      } satisfies TranscriptCue;
    })
    .filter((cue): cue is TranscriptCue => Boolean(cue));

  if (cues.length === 0) {
    throw new Error('No JSON transcript cues found');
  }

  return cues;
}

async function fetchXmlTranscript(
  baseUrl: string,
  targetLanguage?: string | null
): Promise<TranscriptCue[]> {
  const url = new URL(baseUrl);
  if (targetLanguage) {
    url.searchParams.set('tlang', targetLanguage);
  }
  const text = await fetchText(url.toString());
  const xml = new DOMParser().parseFromString(text, 'text/xml');
  const nodes = Array.from(xml.querySelectorAll('text'));

  const cues = nodes
    .map((node) => {
      const startTime = Number.parseFloat(node.getAttribute('start') || '0');
      const duration = Number.parseFloat(node.getAttribute('dur') || '0');
      const cueText = normalizeCueText(decodeXmlText(node.textContent || ''));

      if (!cueText) {
        return null;
      }

      return {
        startTime: Number.isFinite(startTime) ? startTime : 0,
        endTime:
          (Number.isFinite(startTime) ? startTime : 0) +
          (Number.isFinite(duration) && duration > 0 ? duration : 0.1),
        text: cueText,
      } satisfies TranscriptCue;
    })
    .filter((cue): cue is TranscriptCue => Boolean(cue));

  if (cues.length === 0) {
    throw new Error('No XML transcript cues found');
  }

  return cues;
}

async function fetchTranscriptCues(
  baseUrl: string,
  targetLanguage?: string | null
): Promise<TranscriptCue[]> {
  try {
    return await fetchJsonTranscript(baseUrl, targetLanguage);
  } catch {
    return fetchXmlTranscript(baseUrl, targetLanguage);
  }
}

function mapCueDataToTranscriptCues(cues: TranscriptCueData[]): TranscriptCue[] {
  return cues
    .map((cue) => ({
      startTime: cue.startTime,
      endTime: cue.endTime,
      text: normalizeCueText(cue.text),
    }))
    .filter((cue) => cue.text);
}

function parseJsonSafe<T>(value: string | null | undefined): T | null {
  if (!value || typeof value !== 'string') {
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

function pickCaptionTracks(
  tracks: CaptionTrack[],
  preferredLanguage?: string | null,
  options: { allowTranslationFallback?: boolean } = {}
): Array<TranscriptCaptionTrackSelection<CaptionTrack>> {
  return buildTranscriptCaptionTrackSelections(tracks, preferredLanguage, options);
}

function extractCaptionTracksFromScriptText(content: string): CaptionTrack[] {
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

async function readCaptionTracksFromPage(): Promise<CaptionTrack[]> {
  const scripts = Array.from(document.scripts);
  for (const script of scripts) {
    const content = script.textContent || '';
    const tracks = extractCaptionTracksFromScriptText(content);
    if (tracks.length > 0) {
      return tracks;
    }
  }

  return [];
}

async function waitForYouTubeVideoContext(expectedPageKey: string): Promise<void> {
  const deadline = Date.now() + TRANSCRIPT_CONTEXT_READY_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (!getCurrentVideoId()) {
      return;
    }

    if (window.location.pathname !== expectedPageKey.split('?')[0]) {
      return;
    }

    const tracks = await readCaptionTracksFromPage();
    if (tracks.length > 0 || hasUsableVideoTitle()) {
      return;
    }

    await wait(TRANSCRIPT_CONTEXT_READY_POLL_INTERVAL_MS);
  }
}

async function tryProviderTranscript(
  videoId: string,
  preferredLanguage: string | null
): Promise<TranscriptLoadCandidate> {
  const candidates = [preferredLanguage || undefined];

  return new Promise((resolve, reject) => {
    const errors: string[] = [];
    let pending = candidates.length;
    let settled = false;

    candidates.forEach((language) => {
      fetchTranscriptFromProvider(videoId, language)
        .then((providerTranscript) => {
          if (settled) {
            return;
          }

          const providerCues = mapCueDataToTranscriptCues(providerTranscript.cues);
          const providerItems = buildTranscriptBlocks(providerCues);
          if (providerItems.length > 0) {
            settled = true;
            resolve({
              items: providerItems,
              source: 'caption-track',
              detail: (providerTranscript.diagnostics || []).join(','),
              language: providerTranscript.language || null,
              fallbackLanguage: providerTranscript.fallbackLanguage || null,
              availableLanguages: providerTranscript.availableLanguages || [],
              translated: Boolean(
                preferredLanguage &&
                  normalizePreferredLanguage(providerTranscript.language) ===
                    normalizePreferredLanguage(preferredLanguage) &&
                  !(providerTranscript.availableLanguages || []).some(
                    (language) =>
                      normalizePreferredLanguage(language) ===
                      normalizePreferredLanguage(preferredLanguage)
                  )
              ),
            });
            return;
          }

          errors.push(`provider-empty:${language || 'auto'}`);
        })
        .catch((error) => {
          const reason = error instanceof Error && error.message ? error.message : 'provider-failed';
          errors.push(`${language || 'auto'}:${reason}`);
        })
        .finally(() => {
          pending -= 1;
          if (pending === 0 && !settled) {
            settled = true;
            reject(new Error(errors[0] || 'provider-failed'));
          }
        });
    });
  });
}

async function tryPageCaptionTrackTranscript(
  preferredLanguage: string | null,
  options: { allowTranslationFallback?: boolean } = {}
): Promise<TranscriptLoadCandidate> {
  const tracks = await readCaptionTracksFromPage();
  const selections = pickCaptionTracks(tracks, preferredLanguage, options);
  if (selections.length === 0) {
    throw new Error('no-caption-track');
  }

  const errors: string[] = [];
  for (const selection of selections) {
    const track = selection.track;
    const baseUrl = selection.track.baseUrl;
    if (!baseUrl) {
      continue;
    }

    try {
      const cues = await fetchTranscriptCues(baseUrl, selection.targetLanguage);
      const items = buildTranscriptBlocks(cues);
      if (items.length === 0) {
        errors.push('empty-cues');
        continue;
      }

      const trackLanguage = track.languageCode || null;
      const normalizedPreferred = normalizePreferredLanguage(preferredLanguage);
      const isFallbackLanguage = Boolean(
        normalizedPreferred &&
          trackLanguage &&
          !transcriptLanguagesCompatible(normalizedPreferred, trackLanguage)
      );
      const fallbackLanguage =
        selection.translated || isFallbackLanguage ? trackLanguage : null;
      const detailSuffix = selection.translated
        ? `,translated=${selection.targetLanguage}`
        : fallbackLanguage
          ? `,fallback=${fallbackLanguage}`
          : '';

      return {
        items,
        source: 'caption-track',
        detail: `caption-track=${track.languageCode || track.vssId || 'unknown'}${detailSuffix}`,
        language: selection.targetLanguage || track.languageCode || null,
        fallbackLanguage,
        availableLanguages: tracks
          .map((item) => item.languageCode)
          .filter((language): language is string => Boolean(language)),
        translated: selection.translated,
      };
    } catch (error) {
      errors.push(error instanceof Error && error.message ? error.message : 'caption-fetch-failed');
    }
  }

  throw new Error(errors.find((item) => item !== 'empty-cues') || errors[0] || 'empty-cues');
}

function getRetryDelay(attemptNumber: number): number {
  return TRANSCRIPT_RETRY_DELAY_MS * Math.max(1, attemptNumber);
}

export class YouTubeTranscriptAdapter {
  private currentPageKey: string | null = null;
  private currentResult: OutlineAnalysisResult | null = null;
  private loadPromise: Promise<void> | null = null;
  private onStateChange?: () => void;
  private status: TranscriptStatus = 'idle';
  private loadAttempts = 0;
  private nextRetryAt = 0;
  private retryTimer: number | null = null;
  private lastFailureReason = 'idle';
  private preferredLanguage: string | null = null;
  private configuredPreferredLanguage: string | null = null;
  private currentLanguage: string | null = null;
  private availableLanguages: string[] = [];
  private currentLanguageTranslated = false;
  private requirePreferredLanguageMatchForNextLoad = false;

  constructor(onStateChange?: () => void) {
    this.onStateChange = onStateChange;
  }

  isSupportedPage(): boolean {
    return isYouTubeWatchPage();
  }

  getSnapshot(): string {
    const videoId = getCurrentVideoId() || 'none';
    const itemCount = this.currentResult?.items.length || 0;
    return `${videoId}:${this.preferredLanguage || 'auto'}:${this.currentLanguage || 'none'}:${this.status}:${this.lastFailureReason}:${itemCount}`;
  }

  getResult(): OutlineAnalysisResult | null {
    const pageKey = this.getPageKey();
    if (!pageKey) {
      this.reset();
      return null;
    }

    if (pageKey !== this.currentPageKey) {
      this.currentPageKey = pageKey;
      this.currentResult = null;
      this.loadPromise = null;
      this.status = 'idle';
      this.loadAttempts = 0;
      this.nextRetryAt = 0;
      this.clearRetryTimer();
      this.lastFailureReason = 'idle';
      this.preferredLanguage = null;
      this.currentLanguage = null;
      this.availableLanguages = [];
      this.currentLanguageTranslated = false;
      this.requirePreferredLanguageMatchForNextLoad = false;
    }

    if (this.shouldStartLoad()) {
      this.status = 'loading';
      this.loadAttempts += 1;
      const pendingLoad = this.loadTranscript(pageKey).finally(() => {
        if (this.loadPromise === pendingLoad) {
          this.loadPromise = null;
        }
      });
      this.loadPromise = pendingLoad;
    }

    if (this.currentResult) {
      this.currentResult.pageTitle = this.getPanelTitle();
    }

    return this.currentResult;
  }

  destroy(): void {
    this.reset();
  }

  getStatus(): TranscriptStatus {
    return this.status;
  }

  getFailureReason(): string {
    return this.lastFailureReason;
  }

  getPreferredLanguage(): string | null {
    return this.preferredLanguage;
  }

  getConfiguredPreferredLanguage(): string | null {
    return this.configuredPreferredLanguage;
  }

  getCurrentLanguage(): string | null {
    return this.currentLanguage;
  }

  getAvailableLanguages(): string[] {
    return [...this.availableLanguages];
  }

  isCurrentLanguageTranslated(): boolean {
    return this.currentLanguageTranslated;
  }

  setConfiguredPreferredLanguage(language: string | null | undefined): void {
    const normalized = normalizePreferredLanguage(language);
    this.configuredPreferredLanguage = normalized;
  }

  setPreferredLanguage(language: string): void {
    const normalized = normalizePreferredLanguage(language);
    const shouldReload = shouldReloadTranscriptForLanguage(
      {
        preferredLanguage: this.preferredLanguage,
        currentLanguage: this.currentLanguage,
        currentLanguageTranslated: this.currentLanguageTranslated,
        hasCurrentResult: Boolean(this.currentResult),
      },
      language
    );

    if (!normalized || (normalized === this.preferredLanguage && !shouldReload)) {
      return;
    }

    this.preferredLanguage = normalized;
    this.requirePreferredLanguageMatchForNextLoad = true;
    this.currentResult = null;
    this.loadPromise = null;
    this.status = 'idle';
    this.loadAttempts = 0;
    this.nextRetryAt = 0;
    this.clearRetryTimer();
    this.lastFailureReason = 'idle';
    this.currentLanguage = null;
    this.currentLanguageTranslated = false;
    this.onStateChange?.();
  }

  getPanelTitle(): string {
    return getVideoTitle();
  }

  private reset(): void {
    this.currentPageKey = null;
    this.currentResult = null;
    this.loadPromise = null;
    this.status = 'idle';
    this.loadAttempts = 0;
    this.nextRetryAt = 0;
    this.clearRetryTimer();
    this.lastFailureReason = 'idle';
    this.preferredLanguage = null;
    this.configuredPreferredLanguage = null;
    this.currentLanguage = null;
    this.availableLanguages = [];
    this.currentLanguageTranslated = false;
    this.requirePreferredLanguageMatchForNextLoad = false;
  }

  private getPageKey(): string | null {
    if (!this.isSupportedPage()) {
      return null;
    }

    const videoId = getCurrentVideoId();
    return videoId ? `${window.location.pathname}?v=${videoId}` : null;
  }

  private shouldStartLoad(): boolean {
    if (this.currentResult || this.loadPromise || !this.currentPageKey) {
      return false;
    }

    if (this.loadAttempts >= MAX_TRANSCRIPT_LOAD_ATTEMPTS) {
      return false;
    }

    if (this.status !== 'unavailable') {
      return true;
    }

    return Date.now() >= this.nextRetryAt;
  }

  private settleUnavailable(expectedPageKey: string, reason: string): void {
    if (this.currentPageKey !== expectedPageKey) {
      return;
    }

    this.currentResult = null;
    this.status = 'unavailable';
    const retryDelay = getRetryDelay(this.loadAttempts);
    this.nextRetryAt = Date.now() + retryDelay;
    this.lastFailureReason = reason;
    this.scheduleRetry(expectedPageKey, retryDelay);
    this.onStateChange?.();
  }

  private clearRetryTimer(): void {
    if (this.retryTimer === null) {
      return;
    }

    window.clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private scheduleRetry(expectedPageKey: string, retryDelay: number): void {
    this.clearRetryTimer();

    if (this.loadAttempts >= MAX_TRANSCRIPT_LOAD_ATTEMPTS) {
      return;
    }

    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      if (this.currentPageKey === expectedPageKey) {
        this.onStateChange?.();
      }
    }, retryDelay);
  }

  private createResult(items: OutlineItem[], source: TranscriptSource, detail: string): void {
    this.currentResult = {
      pageTitle: this.getPanelTitle(),
      scrollContainerType: 'window',
      items,
      mode: 'transcript',
      source: 'heuristic',
      adaptedBy: 'youtube-transcript',
      diagnostics: [`youtube-transcript=${items.length}`, `transcript-source=${source}`, detail],
    };
  }

  private async loadTranscript(expectedPageKey: string): Promise<void> {
    try {
      await waitForYouTubeVideoContext(expectedPageKey);
      if (this.currentPageKey !== expectedPageKey) {
        return;
      }

      const videoId = getCurrentVideoId();
      if (videoId) {
        const candidate = await this.getFirstTranscriptCandidate(videoId);
        if (candidate && this.currentPageKey === expectedPageKey) {
          this.applyCandidate(candidate);
          return;
        }

        if (this.requirePreferredLanguageMatchForNextLoad) {
          this.settleUnavailable(
            expectedPageKey,
            this.lastFailureReason || 'preferred-language-unavailable'
          );
          return;
        }
      }

      const domCues = await readTranscriptCuesFromDomWithPanelOpen();
      if (domCues.length > 0) {
        const items = buildTranscriptBlocks(domCues);
        if (items.length > 0 && this.currentPageKey === expectedPageKey) {
          this.applyCandidate({
            items,
            source: 'dom-panel',
            detail: `dom-cues=${domCues.length}`,
            language: this.preferredLanguage,
            fallbackLanguage: null,
            availableLanguages: this.availableLanguages,
            translated: false,
          });
          return;
        }
      }

      this.settleUnavailable(expectedPageKey, 'no-caption-track');
    } catch (error) {
      const reason = error instanceof Error && error.message ? error.message : 'load-failed';
      this.settleUnavailable(expectedPageKey, reason);
    }
  }

  private async getFirstTranscriptCandidate(videoId: string): Promise<TranscriptLoadCandidate | null> {
    const isExplicitLanguageRequest = Boolean(
      this.preferredLanguage && this.requirePreferredLanguageMatchForNextLoad
    );
    const requestedLanguage = isExplicitLanguageRequest
      ? this.preferredLanguage
      : this.configuredPreferredLanguage;
    const attempts = isExplicitLanguageRequest
      ? [
          tryPageCaptionTrackTranscript(this.preferredLanguage, {
            allowTranslationFallback: true,
          }),
          tryProviderTranscript(videoId, this.preferredLanguage),
        ]
      : [
          ...(this.configuredPreferredLanguage
            ? [
                tryPageCaptionTrackTranscript(this.configuredPreferredLanguage, {
                  allowTranslationFallback: false,
                }),
              ]
            : []),
          tryPageCaptionTrackTranscript(null, { allowTranslationFallback: false }),
          tryProviderTranscript(videoId, null),
        ];
    const settled = await Promise.allSettled(attempts);
    const candidates = settled
      .filter((result): result is PromiseFulfilledResult<TranscriptLoadCandidate> => result.status === 'fulfilled')
      .map((result) => result.value);

    const selected = selectBestTranscriptLanguageCandidate(
      requestedLanguage,
      candidates,
      { requireLanguageMatch: isExplicitLanguageRequest }
    );

    if (selected) {
      return selected;
    }

    const errors = settled
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .map((result) =>
        result.reason instanceof Error && result.reason.message
          ? result.reason.message
          : 'attempt-failed'
      );

    this.lastFailureReason = isExplicitLanguageRequest
      ? 'preferred-language-unavailable'
      : errors.find((item) => item !== 'no-caption-track') || errors[0] || 'load-failed';

    return null;
  }

  private applyCandidate(candidate: TranscriptLoadCandidate): void {
    this.currentLanguage = candidate.language;
    this.availableLanguages = candidate.availableLanguages;
    this.currentLanguageTranslated = candidate.translated;
    this.requirePreferredLanguageMatchForNextLoad = false;
    this.createResult(candidate.items, candidate.source, candidate.detail);
    this.status = 'ready';
    this.nextRetryAt = 0;
    this.clearRetryTimer();
    this.lastFailureReason = 'none';
    this.onStateChange?.();
  }
}
