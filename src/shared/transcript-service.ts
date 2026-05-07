export const DEFAULT_TRANSCRIPT_SERVICE_BASE_URL = 'https://pagenav-transcript-relay.vercel.app';

function normalizeTranscriptServiceBaseUrl(url: string | null | undefined): string | null {
  const trimmed = (url || '').trim().replace(/\/+$/, '');
  return trimmed || null;
}

export function buildTranscriptServiceBaseUrls(
  configuredBaseUrl: string | null | undefined,
  fallbackBaseUrl = DEFAULT_TRANSCRIPT_SERVICE_BASE_URL
): string[] {
  const urls = [
    normalizeTranscriptServiceBaseUrl(configuredBaseUrl),
    normalizeTranscriptServiceBaseUrl(fallbackBaseUrl),
  ].filter((url): url is string => Boolean(url));

  return [...new Set(urls)];
}
