import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeSubscoreBars,
  decisionPillTone,
  formatConvergenceScore,
  formatInlineMarkdown,
  formatMetricValue,
  formatScoreDelta,
  humanizeConvergenceKey,
  humanizeDecision,
  normalizeSeverity,
  renderStructuredProseHtml,
  severityPillTone,
  splitInlineEnumeration,
} from './convergence.ts';

test('computeSubscoreBars calculates proportional widths and semantic tiers', () => {
  const bars = computeSubscoreBars(
    {
      geometry_proportions: 22, // 88% -> high
      materials_weathering: 15, // 60% -> mid
      lighting_atmosphere: 8, // 40% -> low
      bonus_metric: 9, // no weight -> neutral
    },
    {
      geometry_proportions: 25,
      materials_weathering: 25,
      lighting_atmosphere: 20,
    },
    {
      geometry_proportions: 'Geometry & Proportions',
    }
  );

  assert.equal(bars.length, 4);
  assert.deepEqual(bars[0], {
    key: 'geometry_proportions',
    label: 'Geometry & Proportions',
    value: 22,
    weight: 25,
    ratio: 0.88,
    pct: 88,
    tier: 'high',
    scoreText: '22 / 25',
  });
  assert.equal(bars[1].tier, 'mid');
  assert.equal(bars[1].pct, 60);
  assert.equal(bars[2].tier, 'low');
  assert.equal(bars[2].pct, 40);
  assert.equal(bars[3].tier, 'neutral');
  assert.equal(bars[3].pct, null);
  assert.equal(bars[3].scoreText, '9');
});

test('splitInlineEnumeration splits inline numbered prose and preserves abbreviations', () => {
  const res = splitInlineEnumeration(
    'Three main gaps remain: (1) roof pitch is too steep, (2) window trim (e.g. mullions) is missing, and (3) siding color is too dark. Requeue for R2.'
  );
  assert.ok(res);
  assert.equal(res.lead, 'Three main gaps remain:');
  assert.deepEqual(res.items, [
    'roof pitch is too steep',
    'window trim (e.g. mullions) is missing',
    'siding color is too dark.',
  ]);
  assert.equal(res.trailing, 'Requeue for R2.');

  assert.equal(splitInlineEnumeration('Plain paragraph with (1) only one item.'), null);
});

test('renderStructuredProseHtml formats markdown, lists, inline enumerations, and escapes HTML', () => {
  const html = renderStructuredProseHtml(
    'Updated **roof** via `roof_pitch = **35**` & <script>alert(1)</script>.\n\n- Fixed **eaves**\n- Added `gutter`\n\nNext steps: (1) calibrate sun, (2) tighten framing. Ready for review.'
  );

  assert.ok(html.startsWith('<div class="vc-prose">'));
  assert.ok(html.includes('<strong>roof</strong>'));
  assert.ok(html.includes('<code>roof_pitch = **35**</code>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('<ul><li>Fixed <strong>eaves</strong></li><li>Added <code>gutter</code></li></ul>'));
  assert.ok(html.includes('<p>Next steps:</p><ol><li>calibrate sun</li><li>tighten framing.</li></ol><p>Ready for review.</p>'));
});

test('formatInlineMarkdown and renderStructuredProseHtml preserve $-patterns inside code spans', () => {
  assert.equal(
    formatInlineMarkdown('Run `sed s/a/$&/` with `$$10` and `$1` and `a$\'b`'),
    "Run <code>sed s/a/$&/</code> with <code>$$10</code> and <code>$1</code> and <code>a$'b</code>"
  );

  const html = renderStructuredProseHtml('Use **safe** `echo $& $$ $1` now.');
  assert.equal(
    html,
    '<div class="vc-prose"><p>Use <strong>safe</strong> <code>echo $&amp; $$ $1</code> now.</p></div>'
  );
});

test('score, delta, severity, decision, and metric helpers format cleanly', () => {
  assert.equal(formatConvergenceScore(null, 100), 'Pending');
  assert.equal(formatConvergenceScore(86, 100), '86/100');
  assert.equal(formatConvergenceScore(86.5, 100), '86.5/100');

  assert.deepEqual(formatScoreDelta(null, null), { text: '—', tone: 'neutral' });
  assert.deepEqual(formatScoreDelta(72, null), { text: 'baseline', tone: 'neutral' });
  assert.deepEqual(formatScoreDelta(84, 72), { text: '+12', tone: 'good' });
  assert.deepEqual(formatScoreDelta(70, 72), { text: '-2', tone: 'bad' });
  assert.deepEqual(formatScoreDelta(72, 72), { text: '0', tone: 'neutral' });

  assert.equal(normalizeSeverity('p0'), 'P0');
  assert.equal(normalizeSeverity('unknown'), 'P2');
  assert.equal(severityPillTone('P0'), 'bad');
  assert.equal(severityPillTone('P1'), 'warn');
  assert.equal(severityPillTone('P2'), 'neutral');

  assert.equal(humanizeDecision('budget-exhausted'), 'Budget Exhausted');
  assert.equal(decisionPillTone('converged'), 'good');
  assert.equal(decisionPillTone('requeue'), 'accent');
  assert.equal(decisionPillTone('tooling-fault'), 'bad');

  assert.equal(humanizeConvergenceKey('gpu_render_sec'), 'GPU Render Sec');
  assert.equal(formatMetricValue([1920, 1080]), '1920×1080');
  assert.equal(formatMetricValue(true), 'true');
  assert.equal(formatMetricValue([]), 'none');
});
