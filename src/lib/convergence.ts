/**
 * Project-agnostic helpers for Warm Paper visual-convergence round cards.
 *
 * Provides:
 * - Proportional subscore progress bar computation with ratio-based tiers
 * - Safe Markdown (`**bold**`, `` `code` ``, paragraphs, bullet/numbered lists)
 *   and inline `(1) ... (2) ...` enumeration formatting
 * - Severity-accented fix-card normalization (`P0`–`P3`)
 * - Score & delta formatting for round progression tables/cards
 */

export type ConvergenceSeverity = 'P0' | 'P1' | 'P2' | 'P3';
export type SubscoreTier = 'high' | 'mid' | 'low' | 'neutral';
export type PillTone = 'good' | 'bad' | 'warn' | 'accent' | 'neutral';

export interface ConvergenceDiscrepancy {
  rank: number;
  severity: ConvergenceSeverity | string;
  category: string;
  description: string;
  fix_target: string;
}

export interface ConvergenceVerdict {
  round?: number;
  tooling_fault?: boolean;
  fault_reason?: string;
  total_score: number | null;
  subscores?: Record<string, number>;
  p0_count?: number;
  discrepancies?: ConvergenceDiscrepancy[];
  verdict_summary?: string;
}

export interface ConvergenceGateDecision {
  decision: string;
  reason?: string;
}

export interface ConvergenceRound {
  round: number;
  status?: string;
  summary?: string;
  changes_made?: string[];
  metrics?: Record<string, unknown>;
  verdict?: ConvergenceVerdict | null;
  gate_decision?: ConvergenceGateDecision | null;
}

export interface ConvergencePolicy {
  title?: string;
  max_score?: number;
  target_score?: number;
  max_p0?: number;
  rubric?: {
    weights?: Record<string, number>;
  };
}

export interface SubscoreBarModel {
  key: string;
  label: string;
  value: number;
  weight: number | null;
  ratio: number | null;
  pct: number | null;
  tier: SubscoreTier;
  scoreText: string;
}

export interface ScoreDeltaModel {
  text: string;
  tone: 'good' | 'bad' | 'neutral';
}

export interface InlineEnumerationSplit {
  lead: string;
  items: string[];
  trailing: string;
}

const UPPERCASE_TOKENS: ReadonlySet<string> = new Set([
  'gpu',
  'cpu',
  'p0',
  'p1',
  'p2',
  'p3',
  'id',
  'ao',
  'api',
  'hdr',
  'hdri',
  'ok',
  'sec',
  'ui',
  'ux',
]);

const DECISION_LABELS: Readonly<Record<string, string>> = {
  converged: 'Converged',
  requeue: 'Requeue',
  'budget-exhausted': 'Budget Exhausted',
  'tooling-fault': 'Tooling Fault',
  awaiting_judge: 'Awaiting Judge',
  judged: 'Judged',
};

const INLINE_ENUM_RE = /(?:^|(?<=[\s:;(—–-]))\((\d+)\)\s+/g;
const TRAILING_SENTENCE_SPLIT_RE =
  /(?<!\be\.g)(?<!\bi\.e)(?<!\bvs)(?<!\bapprox)(?<!\bfig)(?<!\bno)(?<!\bmin)(?<!\bmax)\.\s+(?=[A-Z])/;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Convert snake_case or kebab-case rubric/metric keys into human-readable labels.
 */
export function humanizeConvergenceKey(
  key: string,
  customLabels?: Readonly<Record<string, string>>
): string {
  const raw = (key || '').trim();
  if (!raw) return '';
  const norm = raw.toLowerCase().replace(/[\s-]+/g, '_');
  if (customLabels) {
    if (customLabels[raw]) return customLabels[raw];
    if (customLabels[norm]) return customLabels[norm];
  }
  const words = raw.split(/[_\-\s]+/).filter(Boolean);
  return words
    .map((word) => {
      const low = word.toLowerCase();
      if (UPPERCASE_TOKENS.has(low)) {
        return low === 'sec' ? 'Sec' : word.toUpperCase();
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

export function humanizeDecision(decision: string): string {
  const raw = (decision || '').trim();
  if (!raw) return '';
  return DECISION_LABELS[raw] ?? humanizeConvergenceKey(raw);
}

export function decisionPillTone(decision: string): PillTone {
  if (decision === 'converged') return 'good';
  if (decision === 'requeue') return 'accent';
  if (decision === 'tooling-fault') return 'bad';
  if (decision === 'budget-exhausted' || decision === 'awaiting_judge') return 'warn';
  return 'neutral';
}

export function normalizeSeverity(severity: string): ConvergenceSeverity {
  const up = String(severity || '').trim().toUpperCase();
  if (up === 'P0' || up === 'P1' || up === 'P2' || up === 'P3') return up;
  return 'P2';
}

export function severityPillTone(severity: string): PillTone {
  const norm = normalizeSeverity(severity);
  if (norm === 'P0') return 'bad';
  if (norm === 'P1') return 'warn';
  return 'neutral';
}

/**
 * Apply lightweight `**bold**` and `` `code` `` formatting to already HTML-escaped text.
 */
export function formatInlineMarkdown(escapedText: string): string {
  const codeTokens: string[] = [];
  let out = escapedText.replace(/`([^`]+)`/g, (_match, inner: string) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${inner}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });
  out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  for (let i = 0; i < codeTokens.length; i++) {
    out = out.replace(`\u0000CODE${i}\u0000`, () => codeTokens[i]);
  }
  return out;
}

/**
 * Split dense inline `(1) ... (2) ... (3) ...` prose into `{ lead, items, trailing }`.
 */
export function splitInlineEnumeration(para: string): InlineEnumerationSplit | null {
  const matches = Array.from(para.matchAll(INLINE_ENUM_RE));
  if (matches.length < 2) return null;

  const startIdx = matches.findIndex((m) => Number.parseInt(m[1], 10) === 1);
  if (startIdx < 0) return null;

  const seq: RegExpMatchArray[] = [];
  let expected = 1;
  for (let i = startIdx; i < matches.length; i++) {
    const m = matches[i];
    if (Number.parseInt(m[1], 10) === expected) {
      seq.push(m);
      expected += 1;
    } else if (seq.length > 0) {
      break;
    }
  }
  if (seq.length < 2) return null;

  const firstIndex = seq[0].index ?? 0;
  const lead = para.slice(0, firstIndex).trim();
  const items: string[] = [];
  let trailing = '';

  for (let i = 0; i < seq.length; i++) {
    const m = seq[i];
    const segStart = (m.index ?? 0) + m[0].length;
    const segEnd = i + 1 < seq.length ? (seq[i + 1].index ?? para.length) : para.length;
    let seg = para.slice(segStart, segEnd).trim();
    if (i + 1 < seq.length) {
      seg = seg.replace(/(?:[,;]\s+(?:and|or)|[,;])\s*$/i, '').trim();
      if (seg) items.push(seg);
    } else {
      const splitMatch = TRAILING_SENTENCE_SPLIT_RE.exec(seg);
      if (splitMatch && splitMatch.index !== undefined) {
        const itemPart = seg.slice(0, splitMatch.index + 1).trim();
        trailing = seg.slice(splitMatch.index + splitMatch[0].length).trim();
        if (itemPart) items.push(itemPart);
      } else if (seg) {
        items.push(seg);
      }
    }
  }

  if (items.length < 2) return null;
  return { lead, items, trailing };
}

/**
 * Safely render Markdown (`**bold**`, `` `code` ``, paragraphs, bullet/numbered lists)
 * and inline `(1)/(2)` enumerations as sanitized HTML inside `<div class="vc-prose">`.
 */
export function renderStructuredProseHtml(text: string): string {
  const cleaned = (text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!cleaned) return '';

  type Block = { kind: 'p'; content: string } | { kind: 'ul' | 'ol'; items: string[] };
  const blocks: Block[] = [];
  let paraLines: string[] = [];
  let listKind: 'ul' | 'ol' | null = null;
  let listItems: string[] = [];

  const flushPara = () => {
    if (paraLines.length > 0) {
      blocks.push({ kind: 'p', content: paraLines.join(' ') });
      paraLines = [];
    }
  };

  const flushList = () => {
    if (listKind && listItems.length > 0) {
      blocks.push({ kind: listKind, items: listItems });
    }
    listKind = null;
    listItems = [];
  };

  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      flushPara();
      flushList();
      continue;
    }
    const ulMatch = line.match(/^[-*]\s+(.+)$/);
    const olMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (ulMatch) {
      flushPara();
      if (listKind !== 'ul') {
        flushList();
        listKind = 'ul';
      }
      listItems.push(ulMatch[1].trim());
    } else if (olMatch) {
      flushPara();
      if (listKind !== 'ol') {
        flushList();
        listKind = 'ol';
      }
      listItems.push(olMatch[1].trim());
    } else {
      flushList();
      paraLines.push(line);
    }
  }

  flushPara();
  flushList();

  const parts: string[] = [];
  for (const block of blocks) {
    if (block.kind === 'ul' || block.kind === 'ol') {
      const itemsHtml = block.items
        .map((item) => `<li>${formatInlineMarkdown(escapeHtml(item))}</li>`)
        .join('');
      parts.push(`<${block.kind}>${itemsHtml}</${block.kind}>`);
      continue;
    }

    const enumParts = splitInlineEnumeration(block.content);
    if (enumParts) {
      if (enumParts.lead) {
        parts.push(`<p>${formatInlineMarkdown(escapeHtml(enumParts.lead))}</p>`);
      }
      const itemsHtml = enumParts.items
        .map((item) => `<li>${formatInlineMarkdown(escapeHtml(item))}</li>`)
        .join('');
      parts.push(`<ol>${itemsHtml}</ol>`);
      if (enumParts.trailing) {
        parts.push(`<p>${formatInlineMarkdown(escapeHtml(enumParts.trailing))}</p>`);
      }
    } else {
      parts.push(`<p>${formatInlineMarkdown(escapeHtml(block.content))}</p>`);
    }
  }

  return `<div class="vc-prose">${parts.join('')}</div>`;
}

function formatCompactNumber(val: number): string {
  return Number.isInteger(val) ? String(val) : String(Number(val.toFixed(2)));
}

/**
 * Compute proportional, ratio-tiered subscore bar models from a verdict's `subscores`
 * and optional rubric `weights`.
 */
export function computeSubscoreBars(
  subscores: Readonly<Record<string, unknown>> | null | undefined,
  weights?: Readonly<Record<string, unknown>> | null,
  customLabels?: Readonly<Record<string, string>>
): SubscoreBarModel[] {
  if (!subscores) return [];
  const bars: SubscoreBarModel[] = [];

  for (const [key, rawVal] of Object.entries(subscores)) {
    if (!isFiniteNumber(rawVal)) continue;
    const label = humanizeConvergenceKey(key, customLabels);
    const rawWeight = weights?.[key];
    if (isFiniteNumber(rawWeight) && rawWeight > 0) {
      const ratio = Math.max(0, Math.min(1, rawVal / rawWeight));
      const pct = Number((ratio * 100).toFixed(1));
      const tier: SubscoreTier = ratio >= 0.8 ? 'high' : ratio >= 0.5 ? 'mid' : 'low';
      bars.push({
        key,
        label,
        value: rawVal,
        weight: rawWeight,
        ratio,
        pct,
        tier,
        scoreText: `${formatCompactNumber(rawVal)} / ${formatCompactNumber(rawWeight)}`,
      });
    } else {
      bars.push({
        key,
        label,
        value: rawVal,
        weight: null,
        ratio: null,
        pct: null,
        tier: 'neutral',
        scoreText: formatCompactNumber(rawVal),
      });
    }
  }

  return bars;
}

export function formatConvergenceScore(
  value: number | null | undefined,
  maxScore = 100
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Pending';
  if (Number.isInteger(value) && Number.isInteger(maxScore)) {
    return `${value}/${maxScore}`;
  }
  return `${value.toFixed(1)}/${formatCompactNumber(maxScore)}`;
}

export function formatScoreDelta(
  current: number | null | undefined,
  previous: number | null | undefined
): ScoreDeltaModel {
  if (current === null || current === undefined || !Number.isFinite(current)) {
    return { text: '—', tone: 'neutral' };
  }
  if (previous === null || previous === undefined || !Number.isFinite(previous)) {
    return { text: 'baseline', tone: 'neutral' };
  }
  const delta = Number((current - previous).toFixed(2));
  const prefix = delta > 0 ? '+' : '';
  const tone = delta > 0 ? 'good' : delta < 0 ? 'bad' : 'neutral';
  return { text: `${prefix}${formatCompactNumber(delta)}`, tone };
}

export function formatMetricValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) {
    if (value.length === 0) return 'none';
    if (
      value.length === 2 &&
      typeof value[0] === 'number' &&
      typeof value[1] === 'number' &&
      Number.isInteger(value[0]) &&
      Number.isInteger(value[1])
    ) {
      return `${value[0]}×${value[1]}`;
    }
    return value.map((item) => String(item)).join(', ');
  }
  return String(value);
}
