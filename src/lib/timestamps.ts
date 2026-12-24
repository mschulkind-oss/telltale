export type TimestampFormat = 'full' | 'age' | 'datetime';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/**
 * Format an elapsed duration as a compact relative age string:
 * `just now`, `12m ago`, `3h 15m ago`, `2d ago`, `4mo ago`.
 */
export function formatRelativeAge(ms: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (diffSec < 45) return 'just now';
  if (diffSec < 3600) return `${Math.max(1, Math.round(diffSec / 60))}m ago`;
  if (diffSec < 86400) {
    const totalMin = Math.floor(diffSec / 60);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return m > 0 ? `${h}h ${m}m ago` : `${h}h ago`;
  }
  if (diffSec < 30 * 86400) return `${Math.round(diffSec / 86400)}d ago`;
  return `${Math.max(1, Math.round(diffSec / (30 * 86400)))}mo ago`;
}

/**
 * Format a timestamp as `Today, 9:15 AM`, `Yesterday, 4:30 PM`, or `Dec 24, 2:05 PM`.
 * Pass `utcOffsetMinutes` (e.g. `-300` for EST) for deterministic rendering,
 * or omit it to use the host/browser local timezone offset.
 */
export function formatEditorialDateTime(
  ms: number,
  nowMs = Date.now(),
  utcOffsetMinutes?: number
): string {
  const offsetMs =
    typeof utcOffsetMinutes === 'number'
      ? utcOffsetMinutes * 60_000
      : -new Date(ms).getTimezoneOffset() * 60_000;
  const refOffsetMs =
    typeof utcOffsetMinutes === 'number'
      ? utcOffsetMinutes * 60_000
      : -new Date(nowMs).getTimezoneOffset() * 60_000;

  const d = new Date(ms + offsetMs);
  const ref = new Date(nowMs + refOffsetMs);
  const dayNum = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86400000);
  const refNum = Math.floor(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate()) / 86400000);
  const diff = refNum - dayNum;

  const datePart =
    diff === 0
      ? 'Today'
      : diff === 1
        ? 'Yesterday'
        : `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}${
            d.getUTCFullYear() !== ref.getUTCFullYear() ? `, ${d.getUTCFullYear()}` : ''
          }`;

  const h24 = d.getUTCHours();
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${datePart}, ${h12}:${mm} ${ampm}`;
}

export function formatJournalTimestamp(
  ms: number,
  format: TimestampFormat = 'full',
  nowMs = Date.now(),
  utcOffsetMinutes?: number
): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  if (format === 'age') return formatRelativeAge(ms, nowMs);
  if (format === 'datetime') return formatEditorialDateTime(ms, nowMs, utcOffsetMinutes);
  return `${formatEditorialDateTime(ms, nowMs, utcOffsetMinutes)} · ${formatRelativeAge(ms, nowMs)}`;
}
