import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTranscriptCaptionTrackSelections,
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

test('treats relay language mismatches as displayable transcript fallback', () => {
  const relayFallback = {
    id: 'relay-en',
    language: 'en',
    translated: false,
  };

  assert.equal(
    getTranscriptCandidateLanguageFitness('zh-Hans', relayFallback),
    'fallback'
  );

  assert.equal(
    selectBestTranscriptLanguageCandidate(
      'zh-Hans',
      [relayFallback],
      { requireLanguageMatch: false }
    )?.id,
    'relay-en'
  );
});

test('keeps raw English auto caption fallback after translated caption attempt', () => {
  const selections = buildTranscriptCaptionTrackSelections(
    [
      {
        baseUrl: 'https://youtube.test/caption',
        languageCode: 'en',
        kind: 'asr',
      },
    ],
    'zh-Hans'
  );

  assert.deepEqual(
    selections.map((selection) => ({
      languageCode: selection.track.languageCode,
      translated: selection.translated,
      targetLanguage: selection.targetLanguage,
    })),
    [
      {
        languageCode: 'en',
        translated: true,
        targetLanguage: 'zh-Hans',
      },
      {
        languageCode: 'en',
        translated: false,
        targetLanguage: null,
      },
    ]
  );
});

test('uses the first native video caption track instead of preferring English by default', () => {
  const selections = buildTranscriptCaptionTrackSelections(
    [
      {
        baseUrl: 'https://youtube.test/fr-caption',
        languageCode: 'fr',
        kind: undefined,
      },
      {
        baseUrl: 'https://youtube.test/en-caption',
        languageCode: 'en',
        kind: undefined,
      },
    ],
    null
  );

  assert.deepEqual(
    selections.map((selection) => ({
      languageCode: selection.track.languageCode,
      translated: selection.translated,
      targetLanguage: selection.targetLanguage,
    })),
    [
      {
        languageCode: 'fr',
        translated: false,
        targetLanguage: null,
      },
    ]
  );
});

test('does not create translated caption selections when translation fallback is disabled', () => {
  const selections = buildTranscriptCaptionTrackSelections(
    [
      {
        baseUrl: 'https://youtube.test/en-caption',
        languageCode: 'en',
        kind: 'asr',
      },
    ],
    'zh-Hans',
    { allowTranslationFallback: false }
  );

  assert.deepEqual(
    selections.map((selection) => ({
      languageCode: selection.track.languageCode,
      translated: selection.translated,
      targetLanguage: selection.targetLanguage,
    })),
    [
      {
        languageCode: 'en',
        translated: false,
        targetLanguage: null,
      },
    ]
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

test('uses fallback candidates for explicit user language selection when target is unavailable', () => {
  const selected = selectBestTranscriptLanguageCandidate(
    'qaa-QM',
    [{ id: 'fallback', language: 'en', fallbackLanguage: 'en', translated: false }],
    { requireLanguageMatch: true }
  );

  assert.equal(selected?.id, 'fallback');
});
