import assert from 'node:assert/strict';
import test from 'node:test';
import { getGroupInfo, stepAcrossGroups, stepWithinGroup, type LightboxNavItem } from './lightboxNav.ts';

test('flat list (no groups) wraps linearly and stepAcrossGroups is a no-op', () => {
  const items: LightboxNavItem[] = [{}, {}, {}];
  assert.deepEqual(getGroupInfo(items, 1), {
    hasGroups: false,
    groupKey: '',
    groupLabel: '',
    groupIndex: 0,
    groupCount: 1,
    itemInGroupIndex: 1,
    groupSize: 3,
  });
  assert.equal(stepWithinGroup(items, 2, 1), 0);
  assert.equal(stepWithinGroup(items, 0, -1), 2);
  assert.equal(stepAcrossGroups(items, 1, 1), 1);
  assert.equal(stepAcrossGroups(items, 1, -1), 1);
});

test('single shared group behaves as flat list', () => {
  const items: LightboxNavItem[] = [
    { group: 'hero', groupLabel: 'Hero' },
    { group: 'hero', groupLabel: 'Hero' },
  ];
  const info = getGroupInfo(items, 0);
  assert.equal(info.hasGroups, false);
  assert.equal(info.groupLabel, 'Hero');
  assert.equal(stepWithinGroup(items, 1, 1), 0);
  assert.equal(stepAcrossGroups(items, 0, 1), 0);
});

test('multi-group list wraps within groups and clamps index when jumping across groups', () => {
  const items: LightboxNavItem[] = [
    { group: 'g1', groupLabel: 'Group 1' }, // 0
    { group: 'g1', groupLabel: 'Group 1' }, // 1
    { group: 'g2', groupLabel: 'Group 2' }, // 2
    { group: 'g2', groupLabel: 'Group 2' }, // 3
    { group: 'g2', groupLabel: 'Group 2' }, // 4
    { group: 'g3', groupLabel: 'Group 3' }, // 5
  ];

  assert.deepEqual(getGroupInfo(items, 3), {
    hasGroups: true,
    groupKey: 'g2',
    groupLabel: 'Group 2',
    groupIndex: 1,
    groupCount: 3,
    itemInGroupIndex: 1,
    groupSize: 3,
  });

  // Wrap within group g2: 2 -> 3 -> 4 -> 2
  assert.equal(stepWithinGroup(items, 4, 1), 2);
  assert.equal(stepWithinGroup(items, 2, -1), 4);
  // Wrap within group g1: 0 <-> 1
  assert.equal(stepWithinGroup(items, 0, -1), 1);
  assert.equal(stepWithinGroup(items, 1, 1), 0);

  // Jump across groups from g2[2] (index 4) -> g3 (only 1 item, clamps to index 5)
  assert.equal(stepAcrossGroups(items, 4, 1), 5);
  // Wrap across groups from g3 (index 5) -> g1[0] (index 0)
  assert.equal(stepAcrossGroups(items, 5, 1), 0);
  // Jump backward from g1[1] (index 1) -> g3 (clamps to index 5)
  assert.equal(stepAcrossGroups(items, 1, -1), 5);
  // Jump forward from g1[1] (index 1) -> g2[1] (index 3)
  assert.equal(stepAcrossGroups(items, 1, 1), 3);
});
