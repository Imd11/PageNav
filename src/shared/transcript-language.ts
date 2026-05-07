export type TranscriptLanguageState = {
  preferredLanguage: string | null | undefined;
  currentLanguage: string | null | undefined;
  currentLanguageTranslated: boolean;
  hasCurrentResult: boolean;
};

export type TranscriptLanguagePayload = {
  language?: string | null;
  fallbackLanguage?: string | null;
  translated?: boolean;
};

export type TranscriptLanguageCandidate<T> = T & TranscriptLanguagePayload;

export type TranscriptLanguageFitness = 'target' | 'fallback' | 'unknown' | 'mismatch';

export type TranscriptCaptionTrackLike = {
  baseUrl?: string | null;
  languageCode?: string | null;
  kind?: string | null;
};

export type TranscriptCaptionTrackSelection<T extends TranscriptCaptionTrackLike> = {
  track: T;
  translated: boolean;
  targetLanguage: string | null;
};

type LanguageIdentity = {
  tag: string;
  language: string;
  script: string | null;
  likelyScript: string | null;
  region: string | null;
};

function normalizeFallbackTag(value: string): string | null {
  const parts = value
    .split('-')
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length === 0 || !/^[a-z]{2,3}$/i.test(parts[0])) {
    return null;
  }

  return parts
    .map((part, index) => {
      if (index === 0) {
        return part.toLowerCase();
      }
      if (/^[a-z]{4}$/i.test(part)) {
        return `${part.slice(0, 1).toUpperCase()}${part.slice(1).toLowerCase()}`;
      }
      if (/^[a-z]{2}$/i.test(part) || /^[0-9]{3}$/.test(part)) {
        return part.toUpperCase();
      }
      return part.toLowerCase();
    })
    .join('-');
}

export function normalizeTranscriptLanguageTag(
  language: string | null | undefined
): string | null {
  const raw = (language || '').trim().replace(/_/g, '-');
  if (!raw) {
    return null;
  }

  const lower = raw.toLowerCase();
  if (
    lower === 'zh-hant' ||
    lower.startsWith('zh-hant-') ||
    lower.startsWith('zh-tw') ||
    lower.startsWith('zh-hk') ||
    lower.startsWith('zh-mo')
  ) {
    return 'zh-Hant';
  }

  if (
    lower === 'zh' ||
    lower === 'zh-hans' ||
    lower.startsWith('zh-hans-') ||
    lower.startsWith('zh-cn') ||
    lower.startsWith('zh-sg')
  ) {
    return 'zh-Hans';
  }

  try {
    return Intl.getCanonicalLocales(raw)[0] || null;
  } catch {
    return normalizeFallbackTag(raw);
  }
}

function getLanguageIdentity(language: string | null | undefined): LanguageIdentity | null {
  const tag = normalizeTranscriptLanguageTag(language);
  if (!tag) {
    return null;
  }

  try {
    const locale = new Intl.Locale(tag);
    let likelyScript: string | null = null;
    try {
      likelyScript = locale.maximize().script || null;
    } catch {
      likelyScript = null;
    }

    return {
      tag,
      language: locale.language.toLowerCase(),
      script: locale.script || null,
      likelyScript,
      region: locale.region || null,
    };
  } catch {
    const [languagePart, ...rest] = tag.split('-');
    const script = rest.find((part) => /^[A-Z][a-z]{3}$/.test(part)) || null;
    const region =
      rest.find((part) => /^[A-Z]{2}$/.test(part) || /^[0-9]{3}$/.test(part)) || null;
    return {
      tag,
      language: languagePart.toLowerCase(),
      script,
      likelyScript: null,
      region,
    };
  }
}

export function transcriptLanguagesCompatible(
  requestedLanguage: string | null | undefined,
  actualLanguage: string | null | undefined
): boolean {
  const requested = getLanguageIdentity(requestedLanguage);
  const actual = getLanguageIdentity(actualLanguage);
  if (!requested || !actual) {
    return false;
  }

  if (requested.tag === actual.tag) {
    return true;
  }

  if (requested.language !== actual.language) {
    return false;
  }

  const requestedScript = requested.script || requested.likelyScript;
  const actualScript = actual.script || actual.likelyScript;
  if (requestedScript && actualScript && requestedScript !== actualScript) {
    return false;
  }

  if (requested.region && actual.region && requested.region !== actual.region) {
    return false;
  }

  return true;
}

export function shouldReloadTranscriptForLanguage(
  state: TranscriptLanguageState,
  requestedLanguage: string | null | undefined
): boolean {
  const requested = normalizeTranscriptLanguageTag(requestedLanguage);
  if (!requested) {
    return false;
  }

  const preferred = normalizeTranscriptLanguageTag(state.preferredLanguage);
  if (requested !== preferred) {
    return true;
  }

  if (!state.hasCurrentResult) {
    return false;
  }

  if (!state.currentLanguage) {
    return true;
  }

  return !transcriptLanguagesCompatible(requested, state.currentLanguage);
}

export function getTranscriptCandidateLanguageFitness(
  requestedLanguage: string | null | undefined,
  candidate: TranscriptLanguagePayload
): TranscriptLanguageFitness {
  const requested = normalizeTranscriptLanguageTag(requestedLanguage);
  if (!requested) {
    return candidate.language ? 'target' : 'unknown';
  }

  if (candidate.language && transcriptLanguagesCompatible(requested, candidate.language)) {
    return 'target';
  }

  if (candidate.fallbackLanguage) {
    return transcriptLanguagesCompatible(requested, candidate.fallbackLanguage)
      ? 'target'
      : 'fallback';
  }

  return candidate.language ? 'fallback' : 'unknown';
}

export function selectBestTranscriptLanguageCandidate<T>(
  requestedLanguage: string | null | undefined,
  candidates: Array<TranscriptLanguageCandidate<T>>,
  options: { requireLanguageMatch: boolean }
): TranscriptLanguageCandidate<T> | null {
  const targetCandidate = candidates.find(
    (candidate) => getTranscriptCandidateLanguageFitness(requestedLanguage, candidate) === 'target'
  );
  if (targetCandidate) {
    return targetCandidate;
  }

  const fallbackCandidate = candidates.find(
    (candidate) =>
      getTranscriptCandidateLanguageFitness(requestedLanguage, candidate) === 'fallback'
  );
  if (fallbackCandidate) {
    return fallbackCandidate;
  }

  if (options.requireLanguageMatch) {
    return null;
  }

  return (
    candidates.find(
      (candidate) =>
        getTranscriptCandidateLanguageFitness(requestedLanguage, candidate) === 'unknown'
    ) || null
  );
}

export function shouldCacheTranscriptForRequestedLanguage(
  requestedLanguage: string | null | undefined,
  transcript: TranscriptLanguagePayload
): boolean {
  const requested = normalizeTranscriptLanguageTag(requestedLanguage);
  if (!requested) {
    return true;
  }

  return getTranscriptCandidateLanguageFitness(requested, transcript) === 'target';
}

export function buildTranscriptCaptionTrackSelections<T extends TranscriptCaptionTrackLike>(
  tracks: T[],
  preferredLanguage?: string | null,
  options: { allowTranslationFallback?: boolean } = {}
): Array<TranscriptCaptionTrackSelection<T>> {
  const usableTracks = tracks.filter((track) => Boolean(track.baseUrl));
  if (usableTracks.length === 0) {
    return [];
  }

  const manualTracks = usableTracks.filter((track) => track.kind !== 'asr');
  const autoTracks = usableTracks.filter((track) => track.kind === 'asr');
  const normalizedPreferred = normalizeTranscriptLanguageTag(preferredLanguage);
  const allowTranslationFallback = options.allowTranslationFallback ?? true;

  const findMatch = (list: T[], language: string): T | null => {
    const normalized = normalizeTranscriptLanguageTag(language);
    if (!normalized) {
      return null;
    }

    return (
      list.find((track) => transcriptLanguagesCompatible(normalized, track.languageCode)) ||
      null
    );
  };

  if (normalizedPreferred) {
    const nativeManualMatch = findMatch(manualTracks, normalizedPreferred);
    if (nativeManualMatch) {
      return [{ track: nativeManualMatch, translated: false, targetLanguage: null }];
    }

    const nativeAutoMatch = findMatch(autoTracks, normalizedPreferred);
    if (nativeAutoMatch) {
      return [{ track: nativeAutoMatch, translated: false, targetLanguage: null }];
    }
  }

  const fallbackTrack = manualTracks[0] || autoTracks[0] || null;
  if (!fallbackTrack) {
    return [];
  }

  if (!normalizedPreferred || !allowTranslationFallback) {
    return [{ track: fallbackTrack, translated: false, targetLanguage: null }];
  }

  return [
    {
      track: fallbackTrack,
      translated: true,
      targetLanguage: normalizedPreferred,
    },
    {
      track: fallbackTrack,
      translated: false,
      targetLanguage: null,
    },
  ];
}
