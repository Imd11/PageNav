import { fetchYouTubeTranscript } from './lib/youtube-transcript-provider.js';

type TranscriptItem = {
  text: string;
  start: number;
  duration: number;
};

type TranscriptResponsePayload = {
  videoId: string;
  transcript: TranscriptItem[];
  language?: string;
  fallbackLanguage?: string;
  availableLanguages?: string[];
  source: 'youtube-direct' | 'supadata';
};

type SuccessCacheEntry = {
  expiresAt: number;
  payload: TranscriptResponsePayload;
};

const SUCCESS_CACHE_TTL_MS = 2 * 60 * 1000;
const MAX_SUCCESS_CACHE_ENTRIES = 100;

const globalRelayState = globalThis as typeof globalThis & {
  __pagenavTranscriptSuccessCache?: Map<string, SuccessCacheEntry>;
  __pagenavTranscriptInflight?: Map<string, Promise<TranscriptResponsePayload | null>>;
};

function getSuccessCache(): Map<string, SuccessCacheEntry> {
  if (!globalRelayState.__pagenavTranscriptSuccessCache) {
    globalRelayState.__pagenavTranscriptSuccessCache = new Map();
  }

  return globalRelayState.__pagenavTranscriptSuccessCache;
}

function getInflightRequests(): Map<string, Promise<TranscriptResponsePayload | null>> {
  if (!globalRelayState.__pagenavTranscriptInflight) {
    globalRelayState.__pagenavTranscriptInflight = new Map();
  }

  return globalRelayState.__pagenavTranscriptInflight;
}

function buildRequestKey(videoId: string, lang?: string): string {
  return `${videoId}::${lang || ''}`;
}

function buildLanguageCandidates(lang?: string): Array<string | undefined> {
  const candidates = [lang, 'en', undefined];
  const seen = new Set<string>();

  return candidates.filter((candidate) => {
    const key = candidate || 'auto';
    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
}

function getCachedSuccess(key: string): TranscriptResponsePayload | null {
  const cache = getSuccessCache();
  const entry = cache.get(key);
  if (!entry) {
    return null;
  }

  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }

  return entry.payload;
}

function setCachedSuccess(key: string, payload: TranscriptResponsePayload): void {
  const cache = getSuccessCache();
  cache.set(key, {
    expiresAt: Date.now() + SUCCESS_CACHE_TTL_MS,
    payload,
  });

  if (cache.size <= MAX_SUCCESS_CACHE_ENTRIES) {
    return;
  }

  const oldestKey = cache.keys().next().value;
  if (oldestKey) {
    cache.delete(oldestKey);
  }
}

function setCorsHeaders(res: any): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function normalizeSupadataSegments(content: any[]): TranscriptItem[] {
  const sampleSize = Math.min(5, content.length);
  let totalOffset = 0;
  let offsetCount = 0;

  for (let index = 0; index < sampleSize; index += 1) {
    const value = content[index]?.offset ?? content[index]?.start ?? 0;
    if (typeof value === 'number' && value > 0) {
      totalOffset += value;
      offsetCount += 1;
    }
  }

  const isMilliseconds = offsetCount > 0 && totalOffset / offsetCount > 500;

  return content
    .map((item) => ({
      text: String(item?.text || item?.content || '').replace(/^>>\s*/gm, '').trim(),
      start: isMilliseconds
        ? Number(item?.offset ?? item?.start ?? 0) / 1000
        : Number(item?.offset ?? item?.start ?? 0),
      duration: isMilliseconds
        ? Number(item?.duration ?? 0) / 1000
        : Number(item?.duration ?? 0),
    }))
    .filter((item) => item.text);
}

async function fetchSupadataTranscript(
  videoId: string,
  lang?: string
): Promise<{
  transcript: TranscriptItem[];
  language?: string;
  availableLanguages?: string[];
  source: 'supadata';
} | null> {
  const supadataKey = process.env.SUPADATA_API_KEY;
  if (!supadataKey) {
    return null;
  }

  const url = new URL('https://api.supadata.ai/v1/transcript');
  url.searchParams.set('url', `https://www.youtube.com/watch?v=${videoId}`);
  if (lang) {
    url.searchParams.set('lang', lang);
  }

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'x-api-key': supadataKey,
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    return null;
  }

  const payload = (await response.json()) as Record<string, unknown>;
  const content = Array.isArray(payload?.content)
    ? (payload.content as any[])
    : Array.isArray(payload?.transcript)
      ? (payload.transcript as any[])
      : Array.isArray(payload)
        ? (payload as any[])
        : null;

  if (!content || content.length === 0) {
    return null;
  }

  return {
    transcript: normalizeSupadataSegments(content),
    language: typeof payload?.lang === 'string' ? payload.lang : undefined,
    availableLanguages: Array.isArray(payload?.availableLangs)
      ? (payload.availableLangs as unknown[]).filter((value): value is string => typeof value === 'string')
      : undefined,
    source: 'supadata',
  };
}

async function resolveTranscriptPayload(
  videoId: string,
  lang?: string
): Promise<TranscriptResponsePayload | null> {
  let directResult: Awaited<ReturnType<typeof fetchYouTubeTranscript>> = null;
  try {
    directResult = await fetchYouTubeTranscript(videoId, lang);
  } catch (error) {
    console.warn('[YT-TRANSCRIPT] Direct transcript provider failed:', error);
  }

  if (directResult && directResult.segments.length > 0) {
    return {
      videoId,
      transcript: directResult.segments,
      language: directResult.language,
      fallbackLanguage: directResult.fallbackLanguage,
      availableLanguages: directResult.availableLanguages,
      source: 'youtube-direct',
    };
  }

  const supadataResult = await fetchSupadataTranscript(videoId, lang);
  if (supadataResult && supadataResult.transcript.length > 0) {
    return {
      videoId,
      transcript: supadataResult.transcript,
      language: supadataResult.language,
      availableLanguages: supadataResult.availableLanguages,
      source: supadataResult.source,
    };
  }

  return null;
}

async function getTranscriptPayload(
  videoId: string,
  lang?: string
): Promise<TranscriptResponsePayload | null> {
  const key = buildRequestKey(videoId, lang);
  const cached = getCachedSuccess(key);
  if (cached) {
    return cached;
  }

  const inflightRequests = getInflightRequests();
  const existingRequest = inflightRequests.get(key);
  if (existingRequest) {
    return existingRequest;
  }

  const requestPromise = resolveTranscriptPayload(videoId, lang)
    .then((payload) => {
      if (payload) {
        setCachedSuccess(key, payload);
      }
      return payload;
    })
    .finally(() => {
      if (inflightRequests.get(key) === requestPromise) {
        inflightRequests.delete(key);
      }
    });

  inflightRequests.set(key, requestPromise);
  return requestPromise;
}

async function getTranscriptPayloadWithFallback(
  videoId: string,
  lang?: string
): Promise<TranscriptResponsePayload | null> {
  for (const candidate of buildLanguageCandidates(lang)) {
    let payload: TranscriptResponsePayload | null = null;
    try {
      payload = await getTranscriptPayload(videoId, candidate);
    } catch (error) {
      console.warn('[YT-TRANSCRIPT] Transcript candidate failed:', candidate || 'auto', error);
      continue;
    }

    if (payload) {
      return {
        ...payload,
        fallbackLanguage:
          lang && candidate !== lang
            ? candidate || 'auto'
            : payload.fallbackLanguage,
      };
    }
  }

  return null;
}

function getVideoId(req: any): string {
  if (req.method === 'GET') {
    return String(req.query?.videoId || '').trim();
  }

  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return String(parsed?.videoId || '').trim();
    } catch {
      return '';
    }
  }

  return String(req.body?.videoId || '').trim();
}

function getLang(req: any): string | undefined {
  if (req.method === 'GET') {
    const value = String(req.query?.lang || '').trim();
    return value || undefined;
  }

  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      const value = String(parsed?.lang || '').trim();
      return value || undefined;
    } catch {
      return undefined;
    }
  }

  const value = String(req.body?.lang || '').trim();
  return value || undefined;
}

export default async function handler(req: any, res: any): Promise<void> {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const videoId = getVideoId(req);
  const lang = getLang(req);

  if (!videoId) {
    res.status(400).json({ error: 'videoId is required' });
    return;
  }

  try {
    const payload = await getTranscriptPayloadWithFallback(videoId, lang);
    if (payload) {
      res.status(200).json(payload);
      return;
    }

    res.status(404).json({
      error: 'No transcript available for this video.',
    });
  } catch (error) {
    console.error('[TRANSCRIPT API] Failed:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to fetch transcript',
    });
  }
}
