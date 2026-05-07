import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTranslatedTranscriptPayload,
  parseOpenAiCompatibleTranslationResponse,
  shouldTranslateTranscriptPayload,
} from '../api/transcript.js';

const englishPayload = {
  videoId: 'u8MbwK47kvU',
  transcript: [
    { text: 'Every time I leave Thailand, I get really sad.', start: 9.04, duration: 7 },
    { text: 'This is the longest I have stayed there.', start: 16.04, duration: 4.12 },
  ],
  language: 'en',
  availableLanguages: ['en'],
  source: 'supadata' as const,
};

test('requires translation when requested language differs from returned transcript language', () => {
  assert.equal(shouldTranslateTranscriptPayload(englishPayload, 'zh-Hans'), true);
  assert.equal(
    shouldTranslateTranscriptPayload(
      { ...englishPayload, language: 'zh-Hans', availableLanguages: ['zh-Hans'] },
      'zh-Hans'
    ),
    false
  );
  assert.equal(shouldTranslateTranscriptPayload(englishPayload, undefined), false);
});

test('builds translated transcript payload without changing timestamps', () => {
  const translated = buildTranslatedTranscriptPayload(englishPayload, 'zh-Hans', [
    '每次离开泰国，我都会非常难过。',
    '这是我在那里待得最长的一次。',
  ]);

  assert.deepEqual(translated.transcript, [
    { text: '每次离开泰国，我都会非常难过。', start: 9.04, duration: 7 },
    { text: '这是我在那里待得最长的一次。', start: 16.04, duration: 4.12 },
  ]);
  assert.equal(translated.language, 'zh-Hans');
  assert.equal(translated.fallbackLanguage, 'en');
  assert.equal(translated.source, 'translated');
  assert.deepEqual(translated.availableLanguages, ['en', 'zh-Hans']);
});

test('parses OpenAI-compatible translation JSON and rejects count mismatches', () => {
  const response = {
    choices: [
      {
        message: {
          content: '```json\n["第一句", "第二句"]\n```',
        },
      },
    ],
  };

  assert.deepEqual(parseOpenAiCompatibleTranslationResponse(response, 2), ['第一句', '第二句']);
  assert.throws(
    () => parseOpenAiCompatibleTranslationResponse(response, 3),
    /Translation count mismatch/
  );
});

test('parses indexed translation JSON and leaves missing entries blank for fallback text', () => {
  const response = {
    choices: [
      {
        message: {
          content:
            '{"translations":[{"index":0,"text":"第一句"},{"index":2,"text":"第三句"}]}',
        },
      },
    ],
  };

  assert.deepEqual(parseOpenAiCompatibleTranslationResponse(response, 3), [
    '第一句',
    '',
    '第三句',
  ]);
});
