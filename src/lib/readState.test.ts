import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canonicalizeReportUrl,
  getReadStatus,
  markKeysOpened,
  markKeysRead,
  normalizeKeys,
  parseReadStateRaw,
  readStateTitle,
  type ReadStateMap,
} from './readState.ts';

test('canonicalizeReportUrl normalizes origins, queries, hashes, extensions, and slashes', () => {
  assert.equal(canonicalizeReportUrl('https://example.test/renders/foo.html?x=1#top'), '/renders/foo');
  assert.equal(canonicalizeReportUrl('/docs/my-study/'), '/docs/my-study');
  assert.equal(canonicalizeReportUrl('reports/bar.HTM'), '/reports/bar');
  assert.equal(canonicalizeReportUrl('/'), '/');
  assert.equal(canonicalizeReportUrl('   '), '');
  assert.equal(canonicalizeReportUrl(null), '');
});

test('parseReadStateRaw migrates legacy array, boolean, numeric, and object entries', () => {
  const fromArray = parseReadStateRaw(JSON.stringify(['exp-1', 'exp-2']), 1000);
  assert.deepEqual(fromArray, {
    'exp-1': { openedAt: 1000, readAt: 1000 },
    'exp-2': { openedAt: 1000, readAt: 1000 },
  });

  const fromMixed = parseReadStateRaw(
    JSON.stringify({
      legacyNum: 500,
      legacyBool: true,
      openedOnly: { openedAt: 700 },
      fullEntry: { openedAt: 700, readAt: 800 },
      emptyObj: {},
    }),
    900
  );
  assert.deepEqual(fromMixed, {
    legacyNum: { openedAt: 500, readAt: 500 },
    legacyBool: { openedAt: 900, readAt: 900 },
    openedOnly: { openedAt: 700 },
    fullEntry: { openedAt: 700, readAt: 800 },
  });

  assert.deepEqual(parseReadStateRaw('not-json'), {});
});

test('two-state lifecycle: unread -> opened -> read -> undo preserving opened', () => {
  const map: ReadStateMap = {};
  const keys = ['exp-alpha', '/renders/alpha-report.html'];

  assert.equal(getReadStatus(map, keys), 'unread');
  assert.match(readStateTitle('unread'), /Unread/);

  assert.equal(markKeysOpened(map, keys, 100), true);
  assert.equal(markKeysOpened(map, keys, 200), false);
  assert.equal(getReadStatus(map, keys), 'opened');
  assert.equal(getReadStatus(map, ['/renders/alpha-report']), 'opened');
  assert.match(readStateTitle('opened'), /Opened/);

  assert.equal(markKeysRead(map, keys, true, 300), true);
  assert.equal(getReadStatus(map, keys), 'read');
  assert.match(readStateTitle('read'), /Read/);

  // Undo read while preserving opened state
  assert.equal(markKeysRead(map, keys, false, 400, true), true);
  assert.equal(getReadStatus(map, keys), 'opened');

  // Clear completely
  assert.equal(markKeysRead(map, keys, false, 500, false), true);
  assert.equal(getReadStatus(map, keys), 'unread');
});

test('normalizeKeys deduplicates and canonicalizes URLs while preserving IDs', () => {
  assert.deepEqual(
    normalizeKeys(['exp-1', '/renders/a.html', 'https://host/renders/a.html?v=2', null, '']),
    ['exp-1', '/renders/a']
  );
});
