import { fetchYouTubeTranscript } from './lib/youtube-transcript-provider.js';

type TranscriptItem = {
  text: string;
  start: number;
  duration: number;
};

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
    const directResult = await fetchYouTubeTranscript(videoId, lang);
    if (directResult && directResult.segments.length > 0) {
      res.status(200).json({
        videoId,
        transcript: directResult.segments,
        language: directResult.language,
        availableLanguages: directResult.availableLanguages,
        source: 'youtube-direct',
      });
      return;
    }

    const supadataResult = await fetchSupadataTranscript(videoId, lang);
    if (supadataResult && supadataResult.transcript.length > 0) {
      res.status(200).json({
        videoId,
        transcript: supadataResult.transcript,
        language: supadataResult.language,
        availableLanguages: supadataResult.availableLanguages,
        source: supadataResult.source,
      });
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
