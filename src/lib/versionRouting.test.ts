import assert from 'node:assert/strict';
import test from 'node:test';
import { buildVersionUrl, normalizeBasePath, parseVersionRoute } from './versionRouting.ts';

const VALID = new Set(['v1.0', 'v1.5', 'v2.0/rc1']);

test('normalizeBasePath trims whitespace and trailing slashes', () => {
  assert.equal(normalizeBasePath(''), '');
  assert.equal(normalizeBasePath('  /  '), '');
  assert.equal(normalizeBasePath('/projects/knob/versions///'), '/projects/knob/versions');
});

test('parseVersionRoute reads project-scoped path segment and encoded ids', () => {
  assert.deepEqual(
    parseVersionRoute('/projects/knob/versions/v1.5/', '?compare=v1.0&mode=diff', '/projects/knob/versions', VALID),
    { currentId: 'v1.5', compareId: 'v1.0', mode: 'diff' }
  );
  assert.deepEqual(
    parseVersionRoute('/projects/knob/versions/v2.0%2Frc1/', '', '/projects/knob/versions/', VALID),
    { currentId: 'v2.0/rc1', compareId: '', mode: 'state' }
  );
});

test('parseVersionRoute falls back to ?v= when basePath is empty or segment misses', () => {
  assert.deepEqual(
    parseVersionRoute('/versions/', '?v=v1.0&compare=v1.5&mode=diff', '', VALID),
    { currentId: 'v1.0', compareId: 'v1.5', mode: 'diff' }
  );
  assert.deepEqual(
    parseVersionRoute('/projects/knob/versions/', '?v=v1.5', '/projects/knob/versions', VALID),
    { currentId: 'v1.5', compareId: '', mode: 'state' }
  );
  assert.deepEqual(
    parseVersionRoute('/projects/knob/versions/unknown/', '?compare=nope', '/projects/knob/versions', VALID),
    { currentId: '', compareId: '', mode: 'state' }
  );
});

test('buildVersionUrl emits scoped paths with basePath and ?v= without it', () => {
  assert.equal(
    buildVersionUrl('/versions/', '/projects/knob/versions/', 'v1.5', '', 'state'),
    '/projects/knob/versions/v1.5/'
  );
  assert.equal(
    buildVersionUrl('/versions/', '/projects/knob/versions', 'v1.5', 'v1.0', 'diff'),
    '/projects/knob/versions/v1.5/?compare=v1.0&mode=diff'
  );
  assert.equal(
    buildVersionUrl('/versions/', '/projects/knob/versions', 'v2.0/rc1', '', 'state'),
    '/projects/knob/versions/v2.0%2Frc1/'
  );
  assert.equal(
    buildVersionUrl('/versions/', '', 'v1.5', 'v1.0', 'diff'),
    '/versions/?v=v1.5&compare=v1.0&mode=diff'
  );
});
