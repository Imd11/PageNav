import {
  buildTranscriptCaptionTrackSelections,
  normalizeTranscriptLanguageTag,
  transcriptLanguagesCompatible,
  type TranscriptCaptionTrackSelection,
} from '../../src/shared/transcript-language.js';

export interface TranscriptFetchResult {
  segments: { text: string; start: number; duration: number }[];
  language?: string;
  fallbackLanguage?: string;
  availableLanguages: string[];
}

type TranscriptErrorCode =
  | 'BOT_DETECTED'
  | 'AGE_RESTRICTED'
  | 'VIDEO_UNAVAILABLE'
  | 'TRANSCRIPTS_DISABLED'
  | 'NO_TRANSCRIPT'
  | 'IP_BLOCKED'
  | 'PAGE_FETCH_FAILED'
  | 'INNERTUBE_REJECTED'
  | 'CAPTION_FETCH_FAILED'
  | 'UNKNOWN';

class TranscriptProviderError extends Error {
  code: TranscriptErrorCode;

  constructor(code: TranscriptErrorCode, message: string) {
    super(message);
    this.name = 'TranscriptProviderError';
    this.code = code;
  }
}

interface ClientIdentity {
  name: string;
  clientName: string;
  clientVersion: string;
  userAgent: string;
  apiKey?: string;
}

interface PageData {
  apiKey: string;
  clientVersion: string;
  visitorData: string;
}

interface CaptionTrack {
  baseUrl: string;
  languageCode: string;
  name: string;
  kind?: string;
}

const CLIENTS: ClientIdentity[] = [
  {
    name: 'Android',
    clientName: 'ANDROID',
    clientVersion: '20.10.38',
    userAgent:
      'com.google.android.youtube/20.10.38 (Linux; U; Android 14; en_US; Pixel 8 Pro Build/UD1A.231105.004) gzip',
    apiKey: 'AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w',
  },
  {
    name: 'Web',
    clientName: 'WEB',
    clientVersion: '2.20250326.00.00',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
  },
  {
    name: 'iOS',
    clientName: 'IOS',
    clientVersion: '20.10.4',
    userAgent:
      'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)',
    apiKey: 'AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc',
  },
];

const NAMED_HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal: string) => String.fromCodePoint(parseInt(decimal, 10)))
    .replace(
      /&(amp|lt|gt|quot|apos|nbsp);|&#39;/g,
      (entity) => NAMED_HTML_ENTITIES[entity] ?? entity
    );
}

async function scrapeWatchPage(videoId: string): Promise<PageData> {
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const headers: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.9',
  };

  let html: string;
  try {
    const response = await fetch(url, { headers, redirect: 'follow' });
    html = await response.text();
  } catch (error) {
    throw new TranscriptProviderError('PAGE_FETCH_FAILED', `Failed to fetch YouTube page: ${error}`);
  }

  if (html.includes('action="https://consent.youtube.com/s"')) {
    const consentMatch = html.match(/name="v" value="(.*?)"/);
    if (consentMatch) {
      try {
        const response = await fetch(url, {
          headers: {
            ...headers,
            Cookie: `CONSENT=YES+${consentMatch[1]}`,
          },
          redirect: 'follow',
        });
        html = await response.text();
      } catch {
        // Ignore consent retry failure and continue with original HTML.
      }
    }
  }

  const apiKeyMatch = html.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/);
  const clientVersionMatch = html.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/);
  const visitorDataMatch = html.match(/"VISITOR_DATA"\s*:\s*"([^"]+)"/);

  if (!apiKeyMatch) {
    if (html.includes('"playabilityStatus":{"status":"ERROR"')) {
      throw new TranscriptProviderError('VIDEO_UNAVAILABLE', 'Video is unavailable');
    }
    if (html.includes('Sign in to confirm your age') || html.includes('"LOGIN_REQUIRED"')) {
      throw new TranscriptProviderError('AGE_RESTRICTED', 'Video is age-restricted');
    }
    throw new TranscriptProviderError(
      'PAGE_FETCH_FAILED',
      'Could not extract INNERTUBE_API_KEY from page'
    );
  }

  return {
    apiKey: apiKeyMatch[1],
    clientVersion: clientVersionMatch?.[1] || '2.20250326.00.00',
    visitorData: visitorDataMatch?.[1] || '',
  };
}

async function fetchInnerTubePlayer(
  videoId: string,
  client: ClientIdentity,
  pageData: PageData | null
): Promise<CaptionTrack[]> {
  const apiKey = client.apiKey || pageData?.apiKey;
  if (!apiKey) {
    throw new TranscriptProviderError(
      'PAGE_FETCH_FAILED',
      `No API key available for ${client.name} client`
    );
  }

  const body: Record<string, unknown> = {
    videoId,
    context: {
      client: {
        clientName: client.clientName,
        clientVersion: client.clientVersion,
        userAgent: client.userAgent,
        hl: 'en',
        gl: 'US',
        ...(pageData?.visitorData ? { visitorData: pageData.visitorData } : {}),
      },
    },
  };

  if (client.clientName === 'ANDROID' || client.clientName === 'IOS') {
    body.contentCheckOk = true;
    body.racyCheckOk = true;
  }

  let response: Response;
  try {
    response = await fetch(`https://www.youtube.com/youtubei/v1/player?key=${apiKey}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': client.userAgent,
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw new TranscriptProviderError(
      'INNERTUBE_REJECTED',
      `InnerTube request failed for ${client.name}: ${error}`
    );
  }

  if (response.status === 429) {
    throw new TranscriptProviderError('IP_BLOCKED', `Rate limited (429) with ${client.name} client`);
  }

  if (!response.ok) {
    throw new TranscriptProviderError(
      'INNERTUBE_REJECTED',
      `InnerTube returned ${response.status} for ${client.name}`
    );
  }

  let data: Record<string, unknown>;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new TranscriptProviderError(
      'INNERTUBE_REJECTED',
      `Invalid JSON from InnerTube for ${client.name}`
    );
  }

  const playabilityStatus = data.playabilityStatus as Record<string, unknown> | undefined;
  if (playabilityStatus) {
    const status = playabilityStatus.status as string;
    if (status === 'ERROR' || status === 'UNPLAYABLE') {
      throw new TranscriptProviderError('VIDEO_UNAVAILABLE', `Video is ${status.toLowerCase()}`);
    }
    if (status === 'LOGIN_REQUIRED') {
      const reason = (playabilityStatus.reason as string) || '';
      if (reason.includes('age') || reason.includes('Sign in')) {
        throw new TranscriptProviderError('AGE_RESTRICTED', 'Video is age-restricted');
      }
      throw new TranscriptProviderError('BOT_DETECTED', `Login required: ${reason}`);
    }
  }

  const captions = data.captions as Record<string, unknown> | undefined;
  if (!captions) {
    throw new TranscriptProviderError('TRANSCRIPTS_DISABLED', 'No captions object in InnerTube response');
  }

  const tracklistRenderer = captions.playerCaptionsTracklistRenderer as
    | Record<string, unknown>
    | undefined;
  if (!tracklistRenderer) {
    throw new TranscriptProviderError('TRANSCRIPTS_DISABLED', 'No caption tracklist renderer');
  }

  const captionTracks = tracklistRenderer.captionTracks as Array<Record<string, unknown>> | undefined;
  if (!captionTracks || captionTracks.length === 0) {
    throw new TranscriptProviderError('TRANSCRIPTS_DISABLED', 'No caption tracks available');
  }

  return captionTracks
    .filter((track) => typeof track.baseUrl === 'string' && typeof track.languageCode === 'string')
    .map((track) => {
      const nameObj = track.name as Record<string, unknown> | undefined;
      let name = 'Unknown';
      if (nameObj) {
        if (typeof nameObj.simpleText === 'string') {
          name = nameObj.simpleText;
        } else if (Array.isArray(nameObj.runs)) {
          name = (nameObj.runs as Array<{ text?: string }>).map((run) => run.text || '').join('');
        }
      }

      return {
        baseUrl: track.baseUrl as string,
        languageCode: track.languageCode as string,
        kind: typeof track.kind === 'string' ? track.kind : undefined,
        name,
      };
    });
}

function parseCaptionXml(xml: string): { text: string; start: number; duration: number }[] {
  const segments: { text: string; start: number; duration: number }[] = [];

  function cleanText(raw: string): string {
    return decodeHtmlEntities(raw.replace(/<[^>]*>/g, '').replace(/\n/g, ' ')).trim();
  }

  const pRegex = /<p\s+t="([^"]*)"(?:\s+d="([^"]*)")?[^>]*>([\s\S]*?)<\/p>/g;
  let match: RegExpExecArray | null;
  let foundP = false;

  while ((match = pRegex.exec(xml)) !== null) {
    foundP = true;
    const start = (parseFloat(match[1]) || 0) / 1000;
    const duration = (parseFloat(match[2]) || 0) / 1000;
    const text = cleanText(match[3] || '');

    if (text) {
      segments.push({ text, start, duration });
    }
  }

  if (foundP) {
    return segments;
  }

  const textRegex = /<text\s+start="([^"]*)"(?:\s+dur="([^"]*)")?[^>]*>([\s\S]*?)<\/text>/g;
  while ((match = textRegex.exec(xml)) !== null) {
    const start = parseFloat(match[1]) || 0;
    const duration = parseFloat(match[2]) || 0;
    const text = cleanText(match[3] || '');

    if (text) {
      segments.push({ text, start, duration });
    }
  }

  return segments;
}

async function fetchCaptionTrack(
  baseUrl: string,
  targetLanguage?: string
): Promise<{ text: string; start: number; duration: number }[]> {
  const url = new URL(baseUrl);
  if (!url.searchParams.has('fmt')) {
    url.searchParams.set('fmt', '3');
  }
  if (targetLanguage) {
    url.searchParams.set('tlang', targetLanguage);
  }

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
  } catch (error) {
    throw new TranscriptProviderError(
      'CAPTION_FETCH_FAILED',
      `Failed to download caption track: ${error}`
    );
  }

  if (!response.ok) {
    throw new TranscriptProviderError(
      'CAPTION_FETCH_FAILED',
      `Caption track returned ${response.status}`
    );
  }

  return parseCaptionXml(await response.text());
}

function selectBestTracks(
  tracks: CaptionTrack[],
  preferredLang?: string
): Array<TranscriptCaptionTrackSelection<CaptionTrack>> {
  return buildTranscriptCaptionTrackSelections(tracks, preferredLang);
}

function getAvailableLanguageCodes(tracks: CaptionTrack[]): string[] {
  return [...new Set(tracks.map((track) => track.languageCode))];
}

function shouldTryNextClient(error: TranscriptProviderError): boolean {
  switch (error.code) {
    case 'BOT_DETECTED':
    case 'IP_BLOCKED':
    case 'INNERTUBE_REJECTED':
    case 'PAGE_FETCH_FAILED':
      return true;
    case 'VIDEO_UNAVAILABLE':
    case 'AGE_RESTRICTED':
    case 'TRANSCRIPTS_DISABLED':
    case 'NO_TRANSCRIPT':
      return false;
    default:
      return true;
  }
}

function getFallbackLanguageForSelection(
  preferredLanguage: string | undefined,
  selection: TranscriptCaptionTrackSelection<CaptionTrack>
): string | undefined {
  const trackLanguage = selection.track.languageCode || undefined;
  if (!trackLanguage) {
    return undefined;
  }

  if (selection.translated) {
    return trackLanguage;
  }

  const normalizedPreferred = normalizeTranscriptLanguageTag(preferredLanguage);
  if (
    normalizedPreferred &&
    !transcriptLanguagesCompatible(normalizedPreferred, trackLanguage)
  ) {
    return trackLanguage;
  }

  return undefined;
}

export async function fetchYouTubeTranscript(
  videoId: string,
  preferredLanguage?: string
): Promise<TranscriptFetchResult | null> {
  let pageData: PageData | null = null;
  try {
    pageData = await scrapeWatchPage(videoId);
  } catch (error) {
    console.warn('[YT-TRANSCRIPT] Page scraping failed, will try hardcoded clients:', error);
  }

  let lastError: TranscriptProviderError | null = null;

  for (const client of CLIENTS) {
    if (client.clientName === 'WEB' && !pageData?.apiKey) {
      continue;
    }

    try {
      const captionTracks = await fetchInnerTubePlayer(videoId, client, pageData);
      const selectedTracks = selectBestTracks(captionTracks, preferredLanguage);
      if (selectedTracks.length === 0) {
        lastError = new TranscriptProviderError('NO_TRANSCRIPT', 'No suitable caption track found');
        continue;
      }

      const availableLanguages = getAvailableLanguageCodes(captionTracks);
      for (const selectedTrack of selectedTracks) {
        try {
          const segments = await fetchCaptionTrack(
            selectedTrack.track.baseUrl,
            selectedTrack.targetLanguage || undefined
          );
          if (segments.length === 0) {
            lastError = new TranscriptProviderError(
              'CAPTION_FETCH_FAILED',
              'Caption track returned empty'
            );
            continue;
          }

          return {
            segments,
            language: selectedTrack.translated
              ? selectedTrack.targetLanguage || undefined
              : selectedTrack.track.languageCode,
            fallbackLanguage: getFallbackLanguageForSelection(
              preferredLanguage,
              selectedTrack
            ),
            availableLanguages,
          };
        } catch (error) {
          if (error instanceof TranscriptProviderError) {
            lastError = error;
            console.warn(`[YT-TRANSCRIPT] ${client.name} caption failed:`, error.code, error.message);
            if (!shouldTryNextClient(error)) {
              return null;
            }
            continue;
          }

          lastError = new TranscriptProviderError(
            'UNKNOWN',
            `${client.name} caption threw: ${error}`
          );
        }
      }
    } catch (error) {
      if (error instanceof TranscriptProviderError) {
        lastError = error;
        console.warn(`[YT-TRANSCRIPT] ${client.name} failed:`, error.code, error.message);
        if (!shouldTryNextClient(error)) {
          return null;
        }
      } else {
        lastError = new TranscriptProviderError('UNKNOWN', `${client.name} threw: ${error}`);
      }
    }
  }

  if (lastError) {
    console.error(
      `[YT-TRANSCRIPT] All clients failed for ${videoId}:`,
      lastError.code,
      lastError.message
    );
  }
  return null;
}
