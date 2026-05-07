# Fix YouTube First-Language Transcript Switching Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** YouTube transcript navigation should prefer the user's configured first language for every supported language tag, and clicking an auto-translated language must either show that language or clearly report that it is unavailable.

**Architecture:** Treat transcript language as a state contract: requested language, actual returned language, fallback language, and whether the current load was explicitly requested by the user. Use generic BCP-47-style language tag compatibility instead of enumerating countries or languages. Pick the best transcript candidate by language fitness, not by whichever async request finishes first, and prevent mismatched fallback results from polluting language-specific cache keys.

**Tech Stack:** Chrome Extension Manifest V3, TypeScript, Vite, built-in `node:test`, Chrome storage, YouTube caption track/timedtext, Vercel transcript relay.

---

## Design Review Before Execution

The previous plan had three important holes:

1. It used Chinese examples too heavily. The final implementation must work for an arbitrary valid language tag such as `aa-ET`, `qaa-QM`, `sr-Latn`, `pt-BR`, `es-419`, or `zh-Hant`, not for a hardcoded list of user countries.

2. It matched languages with `split('-')[0]`. That can incorrectly treat region/script variants as interchangeable. The fix must allow parent language fallback only when there is no explicit conflict, and it must reject script conflicts such as `zh-Hans` vs `zh-Hant` or `sr-Latn` vs `sr-Cyrl`.

3. It still allowed a fast English fallback candidate to win before a slower target-language candidate. `getFirstTranscriptCandidate()` currently accepts the first fulfilled promise. That is wrong for this product goal. The implementation must wait for the candidate set, score candidates by language fitness, and only use a fallback language when no target-language candidate exists and the load was not an explicit user click.

Global behavior after this plan:

- First page load may show fallback English if the target first-language transcript is unavailable, but it must keep the target language option visible.
- Explicitly clicking the target first-language option must require a target-compatible result. If unavailable, show unavailable state instead of silently keeping fallback English.
- Cache entries keyed by a requested language must contain a transcript whose actual language is compatible with that requested language.
- Old corrupted cache entries must become unusable automatically.
- The implementation must not depend on Supabase service-role access.

---

### Task 1: Add A Minimal Unit Test Harness

**Files:**
- Modify: `package.json`
- Create: `tests/tsconfig.json`
- Create: `tests/transcript-language.test.ts`

**Step 1: Write the failing tests**

Create `tests/tsconfig.json`:

```json
{
  "extends": "../tsconfig.json",
  "compilerOptions": {
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "noEmit": false,
    "outDir": "../.tmp/tests",
    "rootDir": "..",
    "declaration": false,
    "declarationMap": false,
    "allowImportingTsExtensions": false,
    "types": ["node"]
  },
  "include": [
    "../src/shared/transcript-language.ts",
    "./**/*.test.ts"
  ]
}
```

Create `tests/transcript-language.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getTranscriptCandidateLanguageFitness,
  normalizeTranscriptLanguageTag,
  selectBestTranscriptLanguageCandidate,
  shouldCacheTranscriptForRequestedLanguage,
  shouldReloadTranscriptForLanguage,
  transcriptLanguagesCompatible,
} from '../src/shared/transcript-language.js';

test('normalizes language tags generically without enumerating user countries', () => {
  assert.equal(normalizeTranscriptLanguageTag('aa_ET'), 'aa-ET');
  assert.equal(normalizeTranscriptLanguageTag('qaa-QM'), 'qaa-QM');
  assert.equal(normalizeTranscriptLanguageTag('en-us'), 'en-US');
  assert.equal(normalizeTranscriptLanguageTag('sr-latn'), 'sr-Latn');
});

test('normalizes Chinese script aliases without merging simplified and traditional', () => {
  assert.equal(normalizeTranscriptLanguageTag('zh-CN'), 'zh-Hans');
  assert.equal(normalizeTranscriptLanguageTag('zh_SG'), 'zh-Hans');
  assert.equal(normalizeTranscriptLanguageTag('zh-TW'), 'zh-Hant');
  assert.equal(normalizeTranscriptLanguageTag('zh-HK'), 'zh-Hant');
  assert.equal(transcriptLanguagesCompatible('zh-Hans', 'zh-Hant'), false);
});

test('allows parent language fallback only when no explicit conflict exists', () => {
  assert.equal(transcriptLanguagesCompatible('aa-ET', 'aa'), true);
  assert.equal(transcriptLanguagesCompatible('aa', 'aa-ET'), true);
  assert.equal(transcriptLanguagesCompatible('aa-ET', 'aa-ER'), false);
  assert.equal(transcriptLanguagesCompatible('sr-Latn', 'sr-Cyrl'), false);
});

test('reloads when preferred language matches requested but current transcript is fallback', () => {
  assert.equal(
    shouldReloadTranscriptForLanguage(
      {
        preferredLanguage: 'qaa-QM',
        currentLanguage: 'en',
        currentLanguageTranslated: false,
        hasCurrentResult: true,
      },
      'qaa-QM'
    ),
    true
  );
});

test('does not reload when already showing a compatible requested-language result', () => {
  assert.equal(
    shouldReloadTranscriptForLanguage(
      {
        preferredLanguage: 'aa-ET',
        currentLanguage: 'aa',
        currentLanguageTranslated: true,
        hasCurrentResult: true,
      },
      'aa-ET'
    ),
    false
  );
});

test('does not cache fallback English under an arbitrary requested-language key', () => {
  assert.equal(
    shouldCacheTranscriptForRequestedLanguage('qaa-QM', { language: 'en' }),
    false
  );
});

test('allows caching generic parent-language result under requested regional key', () => {
  assert.equal(
    shouldCacheTranscriptForRequestedLanguage('aa-ET', { language: 'aa' }),
    true
  );
});

test('scores target-compatible candidates above fallback candidates', () => {
  assert.equal(
    getTranscriptCandidateLanguageFitness('qaa-QM', {
      language: 'qaa',
      translated: true,
    }),
    'target'
  );

  assert.equal(
    getTranscriptCandidateLanguageFitness('qaa-QM', {
      language: 'en',
      fallbackLanguage: 'en',
      translated: false,
    }),
    'fallback'
  );
});

test('selects target-language candidate even when fallback candidate is present first', () => {
  const selected = selectBestTranscriptLanguageCandidate(
    'qaa-QM',
    [
      { id: 'fallback', language: 'en', fallbackLanguage: 'en', translated: false },
      { id: 'target', language: 'qaa', translated: true },
    ],
    { requireLanguageMatch: false }
  );

  assert.equal(selected?.id, 'target');
});

test('rejects fallback candidates for explicit user language selection', () => {
  const selected = selectBestTranscriptLanguageCandidate(
    'qaa-QM',
    [{ id: 'fallback', language: 'en', fallbackLanguage: 'en', translated: false }],
    { requireLanguageMatch: true }
  );

  assert.equal(selected, null);
});
```

Modify `package.json` scripts, preserving all existing scripts:

```json
{
  "scripts": {
    "test:unit": "rm -rf .tmp/tests && tsc -p tests/tsconfig.json && node --test .tmp/tests/tests/*.test.js"
  }
}
```

**Step 2: Run the failing tests**

Run:

```bash
npm run test:unit
```

Expected:

```text
Cannot find module '../src/shared/transcript-language.js'
```

**Step 3: Do not commit**

Leave the failing tests in place for Task 2.

---

### Task 2: Add Generic Transcript Language Helpers

**Files:**
- Create: `src/shared/transcript-language.ts`
- Test: `tests/transcript-language.test.ts`

**Step 1: Implement the helper module**

Create `src/shared/transcript-language.ts`:

```ts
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

export function normalizeTranscriptLanguageTag(language: string | null | undefined): string | null {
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
    const region = rest.find((part) => /^[A-Z]{2}$/.test(part) || /^[0-9]{3}$/.test(part)) || null;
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

  return candidate.language ? 'mismatch' : 'unknown';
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

  if (options.requireLanguageMatch) {
    return null;
  }

  return (
    candidates.find(
      (candidate) => getTranscriptCandidateLanguageFitness(requestedLanguage, candidate) === 'fallback'
    ) ||
    candidates.find(
      (candidate) => getTranscriptCandidateLanguageFitness(requestedLanguage, candidate) === 'unknown'
    ) ||
    null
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
```

**Step 2: Run unit tests**

Run:

```bash
npm run test:unit
```

Expected:

```text
# pass 10
```

**Step 3: Run typecheck**

Run:

```bash
npx tsc --noEmit
```

Expected:

```text
no output
```

**Step 4: Commit**

```bash
git add package.json tests/tsconfig.json tests/transcript-language.test.ts src/shared/transcript-language.ts
git commit -m "test: cover transcript language matching"
```

---

### Task 3: Centralize Existing First-Language Normalization

**Files:**
- Modify: `src/shared/storage.ts:1-40`
- Modify: `src/options/main.ts:118-158`
- Modify: `src/content/runtime/bootstrap.ts:45-135`
- Modify: `src/content/youtube/transcript.ts:1-121`
- Modify: `src/background/index.ts:1-20`
- Test: `tests/transcript-language.test.ts`

**Step 1: Replace duplicate normalization in storage**

In `src/shared/storage.ts`, import:

```ts
import { normalizeTranscriptLanguageTag } from './transcript-language';
```

Delete the local `normalizeTranscriptLanguage()` function and update `detectBrowserTranscriptLanguage()`:

```ts
function detectBrowserTranscriptLanguage(): string {
  const languages = typeof navigator !== 'undefined' ? navigator.languages : null;
  const primary = languages?.[0] || (typeof navigator !== 'undefined' ? navigator.language : '') || 'en';
  return normalizeTranscriptLanguageTag(primary) || 'en';
}
```

Update settings normalization:

```ts
      preferredTranscriptLanguage:
        normalizeTranscriptLanguageTag(raw.preferredTranscriptLanguage) ||
        detectBrowserTranscriptLanguage(),
```

**Step 2: Replace duplicate normalization in options**

In `src/options/main.ts`, import:

```ts
import { normalizeTranscriptLanguageTag } from '../shared/transcript-language';
```

Delete the local `normalizeTranscriptLanguage()` function and update all callers:

```ts
function detectBrowserTranscriptLanguage(): string {
  const primary = navigator.languages?.[0] || navigator.language || 'en';
  return normalizeTranscriptLanguageTag(primary) || 'en';
}
```

Replace:

```ts
normalizeTranscriptLanguage(...)
```

with:

```ts
normalizeTranscriptLanguageTag(...)
```

**Step 3: Replace duplicate matching in runtime bootstrap**

In `src/content/runtime/bootstrap.ts`, import:

```ts
import {
  normalizeTranscriptLanguageTag,
  transcriptLanguagesCompatible,
} from '../../shared/transcript-language';
```

Replace `normalizeTranscriptLanguageCode()`:

```ts
function normalizeTranscriptLanguageCode(language: string): string {
  return (normalizeTranscriptLanguageTag(language) || language.trim()).toLowerCase();
}
```

Replace `transcriptLanguagesMatch()`:

```ts
function transcriptLanguagesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  return transcriptLanguagesCompatible(a, b);
}
```

Keep `TRANSCRIPT_LANGUAGE_LABELS` and `formatTranscriptLanguageLabel()` as UI label helpers only. They are not the source of language truth.

**Step 4: Replace duplicate normalization in YouTube adapter**

In `src/content/youtube/transcript.ts`, import:

```ts
import {
  normalizeTranscriptLanguageTag,
  selectBestTranscriptLanguageCandidate,
  shouldReloadTranscriptForLanguage,
  transcriptLanguagesCompatible,
} from '../../shared/transcript-language';
```

Replace `normalizePreferredLanguage()`:

```ts
function normalizePreferredLanguage(language: string | null | undefined): string | null {
  return normalizeTranscriptLanguageTag(language);
}
```

Update the `findMatch()` helper inside `pickCaptionTrack()`:

```ts
  const findMatch = (list: CaptionTrack[], language: string) => {
    const normalized = normalizePreferredLanguage(language);
    if (!normalized) {
      return null;
    }

    return list.find((track) => transcriptLanguagesCompatible(normalized, track.languageCode));
  };
```

**Step 5: Replace cache normalization in background**

In `src/background/index.ts`, import:

```ts
import {
  normalizeTranscriptLanguageTag,
  shouldCacheTranscriptForRequestedLanguage,
} from '../shared/transcript-language';
```

Replace `normalizeTranscriptCacheLanguage()`:

```ts
function normalizeTranscriptCacheLanguage(language: string | undefined): string {
  return normalizeTranscriptLanguageTag(language)?.toLowerCase() || 'auto';
}
```

**Step 6: Run tests and build**

Run:

```bash
npm run test:unit
npm run build
```

Expected:

```text
Unit tests pass.
Build succeeds.
```

**Step 7: Commit**

```bash
git add src/shared/storage.ts src/options/main.ts src/content/runtime/bootstrap.ts src/content/youtube/transcript.ts src/background/index.ts
git commit -m "refactor: centralize transcript language matching"
```

---

### Task 4: Make Explicit Language Clicks Require Target-Language Results

**Files:**
- Modify: `src/content/youtube/transcript.ts:970-1280`
- Modify: `src/content/runtime/bootstrap.ts:1310-1376`
- Test: `tests/transcript-language.test.ts`

**Step 1: Track explicit language selection**

In `YouTubeTranscriptAdapter`, add a private flag:

```ts
  private requirePreferredLanguageMatchForNextLoad = false;
```

Reset it on new page:

```ts
      this.requirePreferredLanguageMatchForNextLoad = false;
```

Reset it in `reset()`:

```ts
    this.requirePreferredLanguageMatchForNextLoad = false;
```

**Step 2: Update `setPreferredLanguage()`**

Replace `setPreferredLanguage()` with:

```ts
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
```

This is the core user-visible fix. If the current panel shows English but the user's preferred/requested language is `qaa-QM`, clicking `qaa-QM · Auto translated` now triggers a real reload.

**Step 3: Update candidate metadata**

Extend `TranscriptLoadCandidate`:

```ts
  fallbackLanguage?: string | null;
```

When creating provider candidates, pass through relay fallback metadata:

```ts
              fallbackLanguage: providerTranscript.fallbackLanguage || null,
```

When creating page caption-track candidates, set:

```ts
    fallbackLanguage: selection.translated ? track.languageCode || null : null,
```

When creating DOM candidates, set:

```ts
            fallbackLanguage: null,
```

**Step 4: Replace first-success-wins with best-candidate selection**

Replace `getFirstTranscriptCandidate()` with:

```ts
  private async getFirstTranscriptCandidate(videoId: string): Promise<TranscriptLoadCandidate | null> {
    const attempts = [
      tryPageCaptionTrackTranscript(this.preferredLanguage),
      tryProviderTranscript(videoId, this.preferredLanguage),
    ];

    const settled = await Promise.allSettled(attempts);
    const candidates = settled
      .filter((result): result is PromiseFulfilledResult<TranscriptLoadCandidate> => result.status === 'fulfilled')
      .map((result) => result.value);

    const selected = selectBestTranscriptLanguageCandidate(
      this.preferredLanguage,
      candidates,
      { requireLanguageMatch: this.requirePreferredLanguageMatchForNextLoad }
    );

    if (selected) {
      return selected;
    }

    const errors = settled
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .map((result) => result.reason instanceof Error && result.reason.message ? result.reason.message : 'attempt-failed');

    this.lastFailureReason = this.requirePreferredLanguageMatchForNextLoad
      ? 'preferred-language-unavailable'
      : errors.find((item) => item !== 'no-caption-track') || errors[0] || 'load-failed';

    return null;
  }
```

**Step 5: Clear explicit flag only after successful target-compatible apply**

In `applyCandidate()` add:

```ts
    this.requirePreferredLanguageMatchForNextLoad = false;
```

Do not clear this flag in `settleUnavailable()`. The scheduled retry should still require the user's explicitly requested language.

**Step 6: Add clear unavailable messaging**

In `buildTranscriptUnavailableMessage()` in `src/content/runtime/bootstrap.ts`, before `benignReasons`, add:

```ts
  if (normalizedFailureReason === 'preferred-language-unavailable') {
    return `${baseMessage} ${getMessage(
      'contentTranscriptPreferredLanguageUnavailable',
      undefined,
      'Auto-translated transcript is not available for your selected language on this video.'
    )}`;
  }
```

This uses a fallback string, so locale JSON updates are not required for correctness. Localized strings can be added later.

**Step 7: Run tests and build**

Run:

```bash
npm run test:unit
npm run build
```

Expected:

```text
Unit tests pass.
Build succeeds.
```

**Step 8: Commit**

```bash
git add src/content/youtube/transcript.ts src/content/runtime/bootstrap.ts
git commit -m "fix: require target language on explicit transcript selection"
```

---

### Task 5: Stop Polluting Language-Specific Transcript Cache

**Files:**
- Modify: `src/shared/types.ts:21-31`
- Modify: `src/background/index.ts:491-626`
- Test: `tests/transcript-language.test.ts`

**Step 1: Extend transcript data type**

In `src/shared/types.ts`, extend `YouTubeTranscriptData`:

```ts
export interface YouTubeTranscriptData {
  cues: TranscriptCueData[];
  source: 'transcript-service' | 'youtubei-transcript' | 'youtubei-player' | 'watch-html';
  language?: string;
  fallbackLanguage?: string;
  availableLanguages?: string[];
  diagnostics?: string[];
}
```

**Step 2: Reject old corrupted cache entries**

In `isUsableCachedTranscriptEntry()`, add:

```ts
      shouldCacheTranscriptForRequestedLanguage(requestedLanguage, entry.data)
```

The final predicate should be:

```ts
  return Boolean(
    entry &&
      entry.version === TRANSCRIPT_CACHE_VERSION &&
      entry.videoId === videoId &&
      entry.requestedLanguage === requestedLanguage &&
      now - entry.savedAt < TRANSCRIPT_CACHE_TTL_MS &&
      Array.isArray(entry.data?.cues) &&
      entry.data.cues.length > 0 &&
      shouldCacheTranscriptForRequestedLanguage(requestedLanguage, entry.data)
  );
```

**Step 3: Skip writing mismatched cache entries**

In `cacheYouTubeTranscript()`, after the empty-cue guard, add:

```ts
  if (!shouldCacheTranscriptForRequestedLanguage(preferredLanguage, transcript)) {
    logger.warn(
      `Skipping transcript cache write for language mismatch: requested=${preferredLanguage || 'auto'}, actual=${transcript.language || 'unknown'}, fallback=${transcript.fallbackLanguage || 'none'}`
    );
    return;
  }
```

Do not write fallback English into `videoId:qaa-qm`, `videoId:ja`, `videoId:es`, or any other requested-language key.

**Step 4: Run tests and build**

Run:

```bash
npm run test:unit
npm run build
```

Expected:

```text
Unit tests pass.
Build succeeds.
```

**Step 5: Commit**

```bash
git add src/shared/types.ts src/background/index.ts
git commit -m "fix: reject mismatched transcript cache entries"
```

---

### Task 6: Add Relay Fallback Metadata

**Files:**
- Modify: `api/transcript.ts:6-260`
- Modify: `src/background/index.ts:655-716`

**Step 1: Extend relay response type**

In `api/transcript.ts`, extend `TranscriptResponsePayload`:

```ts
type TranscriptResponsePayload = {
  videoId: string;
  transcript: TranscriptItem[];
  language?: string;
  fallbackLanguage?: string;
  availableLanguages?: string[];
  source: 'youtube-direct' | 'supadata';
};
```

**Step 2: Mark fallback responses**

Replace `getTranscriptPayloadWithFallback()`:

```ts
async function getTranscriptPayloadWithFallback(
  videoId: string,
  lang?: string
): Promise<TranscriptResponsePayload | null> {
  for (const candidate of buildLanguageCandidates(lang)) {
    const payload = await getTranscriptPayload(videoId, candidate);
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
```

Do not remove relay fallback. Initial page load can still use fallback when target language is unavailable.

**Step 3: Read relay metadata in background**

In `src/background/index.ts`, extend payload parsing:

```ts
    fallbackLanguage?: string;
```

Return it:

```ts
    fallbackLanguage: payload.fallbackLanguage,
```

Add diagnostics:

```ts
      `fallbackLanguage=${payload.fallbackLanguage || 'none'}`,
```

**Step 4: Run build**

Run:

```bash
npm run build
```

Expected:

```text
Build succeeds.
```

**Step 5: Commit**

```bash
git add api/transcript.ts src/background/index.ts
git commit -m "fix: tag transcript relay fallbacks"
```

---

### Task 7: Use Compatible Track Selection In The Server Provider

**Files:**
- Modify: `api/lib/youtube-transcript-provider.ts:1-475`

**Step 1: Import shared compatibility helper**

In `api/lib/youtube-transcript-provider.ts`, add:

```ts
import {
  normalizeTranscriptLanguageTag,
  transcriptLanguagesCompatible,
} from '../../src/shared/transcript-language.js';
```

**Step 2: Update `selectBestTrack()` matching**

Replace `findByLang`:

```ts
  const findByLang = (list: CaptionTrack[], lang: string) => {
    const normalized = normalizeTranscriptLanguageTag(lang);
    if (!normalized) {
      return undefined;
    }

    return list.find((track) => transcriptLanguagesCompatible(normalized, track.languageCode));
  };
```

When returning translated target language:

```ts
      targetLanguage: normalizeTranscriptLanguageTag(preferredLang) || preferredLang,
```

This prevents script/region conflicts from being selected as native tracks.

**Step 3: Run build**

Run:

```bash
npm run build
```

Expected:

```text
Build succeeds.
```

**Step 4: Commit**

```bash
git add api/lib/youtube-transcript-provider.ts
git commit -m "fix: use compatible transcript track matching"
```

---

### Task 8: Manual Chrome Verification

**Files:**
- No source changes expected.
- Verify generated output in `dist/`.

**Step 1: Build extension**

Run:

```bash
npm run build
```

Expected:

```text
dist/background.js
dist/content.js
```

**Step 2: Reload the local unpacked extension**

Open `chrome://extensions` and reload only the unpacked extension whose path is:

```text
/Users/yang/Desktop/Chrome-Extensions/PageNav/dist
```

Do not validate against the Chrome Web Store install unless testing the published package.

**Step 3: Clear only the local transcript cache**

In the unpacked extension service worker console:

```js
await chrome.storage.local.remove('pagenav_youtube_transcript_cache');
```

Expected:

```text
undefined
```

**Step 4: Verify reported video**

Open:

```text
https://www.youtube.com/watch?v=96iN2OCOfLs
```

Expected:

```text
PageNav renders transcript navigation.
If the first language target is unavailable at initial load, fallback English may appear.
The first-language auto-translated option remains visible.
Clicking that option triggers visible reload.
If target translation exists, transcript text changes to the target language.
If target translation does not exist, panel shows unavailable message instead of silently staying English.
```

**Step 5: Verify arbitrary first-language behavior without enumerating languages**

In PageNav options, set first language to one built-in option such as Japanese, Korean, Spanish, French, or Indonesian. This is a smoke test only, not the implementation strategy.

Expected for each manual sample:

```text
The selected first language is requested.
Fallback English is not cached under the selected language key.
Explicit click either shows the selected language or shows unavailable state.
```

**Step 6: Inspect cache**

In the extension service worker console:

```js
const cache = (await chrome.storage.local.get('pagenav_youtube_transcript_cache')).pagenav_youtube_transcript_cache;
Object.entries(cache || {}).filter(([key, entry]) => {
  const requested = key.split(':').at(-1);
  return requested && requested !== 'auto' && entry?.data?.language === 'en' && requested !== 'en';
});
```

Expected:

```text
[]
```

**Step 7: Commit build artifacts only if this repo normally commits `dist`**

Check convention:

```bash
git status --short dist
git log --oneline -- dist | head
```

If `dist` is normally committed:

```bash
git add dist
git commit -m "build: refresh extension bundle"
```

If not, do not commit generated files.

---

### Task 9: Final Verification

**Files:**
- Modify only if needed: `src/changelog/main.ts`
- Modify only if needed: locale JSON files

**Step 1: Run all verification**

Run:

```bash
npm run test:unit
npm run build
```

Expected:

```text
Unit tests pass.
Build succeeds.
```

**Step 2: Review the full diff**

Run:

```bash
git diff --stat
git diff -- src/shared/transcript-language.ts src/content/youtube/transcript.ts src/content/runtime/bootstrap.ts src/background/index.ts api/transcript.ts api/lib/youtube-transcript-provider.ts
```

Expected:

```text
Only transcript language matching, candidate selection, fallback metadata, cache validation, tests, and optional changelog/localization changed.
No unrelated formatting churn.
```

**Step 3: Optional changelog**

If this branch is release-bound, add one concise changelog item:

```text
Fixed YouTube transcript language switching so first-language auto-translation reloads correctly and fallback transcripts are not cached as the selected language.
```

**Step 4: Final commit if needed**

If prior task commits do not cover all final changes:

```bash
git add .
git commit -m "fix: make YouTube first-language transcripts reliable"
```

---

## Completion Criteria

- `npm run test:unit` passes.
- `npm run build` passes.
- First-language matching is implemented by generic language tag compatibility, not by enumerating user countries.
- Candidate selection prefers target-compatible transcripts over fallback transcripts even if fallback resolves first.
- Explicit language clicks require target-compatible results.
- Fallback English can never be stored under a non-English requested-language cache key.
- Manual YouTube smoke test confirms visible reload, successful target-language display, or clear unavailable state.
