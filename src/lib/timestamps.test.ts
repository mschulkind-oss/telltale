import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatEditorialDateTime,
  formatJournalTimestamp,
  formatRelativeAge,
} from './timestamps.ts';

test('formatRelativeAge formats seconds, minutes, hours, days, and months', () => {
  const now = Date.UTC(2026, 11, 24, 15, 0, 0);
  assert.equal(formatRelativeAge(now - 10_000, now), 'just now');
  assert.equal(formatRelativeAge(now - 5 * 60_000, now), '5m ago');
  assert.equal(formatRelativeAge(now - 2 * 3600_000, now), '2h ago');
  assert.equal(formatRelativeAge(now - (2 * 3600 + 15 * 60) * 1000, now), '2h 15m ago');
  assert.equal(formatRelativeAge(now - 3 * 86400_000, now), '3d ago');
  assert.equal(formatRelativeAge(now - 65 * 86400_000, now), '2mo ago');
});

test('formatEditorialDateTime formats Today, Yesterday, and calendar dates deterministically', () => {
  // 2026-12-24 14:30 UTC == 9:30 AM EST (UTC-5 -> -300 min)
  const now = Date.UTC(2026, 11, 24, 14, 30, 0);
  assert.equal(formatEditorialDateTime(now - 30 * 60_000, now, -300), 'Today, 9:00 AM');
  assert.equal(formatEditorialDateTime(now - 24 * 3600_000, now, -300), 'Yesterday, 9:30 AM');
  assert.equal(
    formatEditorialDateTime(Date.UTC(2026, 11, 20, 19, 5, 0), now, -300),
    'Dec 20, 2:05 PM'
  );
  assert.equal(
    formatEditorialDateTime(Date.UTC(2025, 10, 3, 17, 0, 0), now, -300),
    'Nov 3, 2025, 12:00 PM'
  );
});

test('formatJournalTimestamp handles full, age, datetime, and invalid inputs', () => {
  const now = Date.UTC(2026, 11, 24, 15, 0, 0);
  const ts = now - 90 * 60_000;
  assert.equal(formatJournalTimestamp(ts, 'age', now, -300), '1h 30m ago');
  assert.equal(formatJournalTimestamp(ts, 'datetime', now, -300), 'Today, 8:30 AM');
  assert.equal(formatJournalTimestamp(ts, 'full', now, -300), 'Today, 8:30 AM · 1h 30m ago');
  assert.equal(formatJournalTimestamp(0, 'full', now, -300), '');
  assert.equal(formatJournalTimestamp(Number.NaN, 'full', now, -300), '');
});
