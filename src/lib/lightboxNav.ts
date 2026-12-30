export interface LightboxNavItem {
  group?: string;
  groupLabel?: string;
}

export interface LightboxGroupInfo {
  hasGroups: boolean;
  groupKey: string;
  groupLabel: string;
  groupIndex: number;
  groupCount: number;
  itemInGroupIndex: number;
  groupSize: number;
}

interface GroupBucket {
  key: string;
  label: string;
  indices: number[];
}

function buildGroups(items: LightboxNavItem[]): GroupBucket[] {
  const buckets: GroupBucket[] = [];
  const byKey = new Map<string, GroupBucket>();

  for (let i = 0; i < items.length; i++) {
    const rawKey = (items[i]?.group ?? '').trim();
    const rawLabel = (items[i]?.groupLabel ?? '').trim();
    let bucket = byKey.get(rawKey);
    if (!bucket) {
      bucket = { key: rawKey, label: rawLabel || rawKey, indices: [] };
      byKey.set(rawKey, bucket);
      buckets.push(bucket);
    } else if (!bucket.label && rawLabel) {
      bucket.label = rawLabel;
    }
    bucket.indices.push(i);
  }

  return buckets;
}

function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return ((index % length) + length) % length;
}

export function getGroupInfo(items: LightboxNavItem[], index: number): LightboxGroupInfo {
  if (items.length === 0) {
    return {
      hasGroups: false,
      groupKey: '',
      groupLabel: '',
      groupIndex: 0,
      groupCount: 0,
      itemInGroupIndex: 0,
      groupSize: 0,
    };
  }

  const safeIdx = clampIndex(index, items.length);
  const buckets = buildGroups(items);
  const hasGroups = buckets.length >= 2;

  if (!hasGroups) {
    const only = buckets[0];
    return {
      hasGroups: false,
      groupKey: only.key,
      groupLabel: only.label,
      groupIndex: 0,
      groupCount: 1,
      itemInGroupIndex: safeIdx,
      groupSize: items.length,
    };
  }

  const groupIndex = buckets.findIndex((b) => b.indices.includes(safeIdx));
  const bucket = buckets[groupIndex >= 0 ? groupIndex : 0];
  const itemInGroupIndex = Math.max(0, bucket.indices.indexOf(safeIdx));

  return {
    hasGroups: true,
    groupKey: bucket.key,
    groupLabel: bucket.label,
    groupIndex: Math.max(0, groupIndex),
    groupCount: buckets.length,
    itemInGroupIndex,
    groupSize: bucket.indices.length,
  };
}

export function stepWithinGroup(items: LightboxNavItem[], index: number, delta: number): number {
  if (items.length === 0) return 0;
  const safeIdx = clampIndex(index, items.length);
  const buckets = buildGroups(items);
  if (buckets.length < 2) {
    return clampIndex(safeIdx + delta, items.length);
  }
  const bucket = buckets.find((b) => b.indices.includes(safeIdx));
  if (!bucket || bucket.indices.length === 0) return safeIdx;
  const pos = bucket.indices.indexOf(safeIdx);
  const nextPos = clampIndex(pos + delta, bucket.indices.length);
  return bucket.indices[nextPos];
}

export function stepAcrossGroups(items: LightboxNavItem[], index: number, delta: number): number {
  if (items.length === 0) return 0;
  const safeIdx = clampIndex(index, items.length);
  const buckets = buildGroups(items);
  if (buckets.length < 2) {
    return safeIdx;
  }
  const groupIndex = buckets.findIndex((b) => b.indices.includes(safeIdx));
  const currentBucket = buckets[groupIndex >= 0 ? groupIndex : 0];
  const itemInGroupIndex = Math.max(0, currentBucket.indices.indexOf(safeIdx));
  const nextGroupIndex = clampIndex(groupIndex + delta, buckets.length);
  const targetBucket = buckets[nextGroupIndex];
  const targetPos = Math.min(itemInGroupIndex, targetBucket.indices.length - 1);
  return targetBucket.indices[targetPos];
}
