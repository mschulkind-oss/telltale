import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countCatalogCategories,
  extractHeadings,
  filterCatalogItems,
  resolveRelativeDocHref,
  slugifyHeading,
  stripDocPreamble,
  type CatalogItem,
} from './docs.ts';

test('stripDocPreamble removes frontmatter and single leading H1', () => {
  const md = [
    '---',
    'title: Example',
    '---',
    '',
    '# Example Title',
    '',
    '## First Section',
    'Body text.',
  ].join('\n');
  assert.equal(stripDocPreamble(md), '## First Section\nBody text.');
});

test('slugifyHeading strips inline formatting and deduplicates anchors', () => {
  assert.equal(slugifyHeading('Setup & `Config` **Notes**'), 'setup-config-notes');
  const md = [
    '## Overview',
    '### Details',
    '```md',
    '## Ignored Inside Fence',
    '```',
    '## Overview',
  ].join('\n');
  assert.deepEqual(extractHeadings(md), [
    { depth: 2, text: 'Overview', id: 'overview' },
    { depth: 3, text: 'Details', id: 'details' },
    { depth: 2, text: 'Overview', id: 'overview-2' },
  ]);
});

test('countCatalogCategories and filterCatalogItems filter accurately', () => {
  const items: CatalogItem[] = [
    { slug: 'bench', title: 'Workbench Plans', category: 'plans', url: '/bench.pdf', badges: ['PDF'] },
    { slug: 'guide', title: 'Soldering Guide', category: 'books', url: '/guide.pdf', badges: ['PDF', 'OCR'] },
    { slug: 'tool', title: 'CAD Helper', category: 'software', url: '/tool.zip' },
  ];
  assert.deepEqual(countCatalogCategories(items), {
    all: 3,
    plans: 1,
    books: 1,
    software: 1,
  });
  assert.equal(filterCatalogItems(items, 'all', '').length, 3);
  assert.deepEqual(
    filterCatalogItems(items, 'books', 'solder').map((i) => i.slug),
    ['guide']
  );
  assert.deepEqual(filterCatalogItems(items, 'plans', 'solder'), []);
});

test('resolveRelativeDocHref normalizes relative markdown links and leaves externals alone', () => {
  const map = new Map([['docs/guides/setup.md', 'guides/setup']]);
  assert.equal(
    resolveRelativeDocHref('../guides/setup.md#install', 'docs/notes', map),
    '/docs/guides/setup/#install'
  );
  assert.equal(
    resolveRelativeDocHref('https://example.com/a.md', 'docs/notes', map),
    'https://example.com/a.md'
  );
  assert.equal(resolveRelativeDocHref('#top', 'docs/notes', map), '#top');
});
