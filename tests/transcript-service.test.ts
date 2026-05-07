import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTranscriptServiceBaseUrls,
  DEFAULT_TRANSCRIPT_SERVICE_BASE_URL,
} from '../src/shared/transcript-service.js';

test('keeps Supadata relay as fallback when a custom transcript API is configured', () => {
  assert.deepEqual(
    buildTranscriptServiceBaseUrls('https://pagenav.aixien.com/'),
    ['https://pagenav.aixien.com', DEFAULT_TRANSCRIPT_SERVICE_BASE_URL]
  );
});

test('does not duplicate the Supadata relay when it is already the configured API', () => {
  assert.deepEqual(
    buildTranscriptServiceBaseUrls(DEFAULT_TRANSCRIPT_SERVICE_BASE_URL),
    [DEFAULT_TRANSCRIPT_SERVICE_BASE_URL]
  );
});
