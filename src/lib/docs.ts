/**
 * Framework-agnostic Markdown document and reference catalog helpers.
 * Browser-safe (zero Node-only imports).
 */

export interface DocHeading {
  depth: 2 | 3;
  text: string;
  id: string;
}

export interface CatalogItem {
  slug: string;
  title: string;
  category: string;
  url: string;
  subtitle?: string;
  meta?: string;
  badges?: string[];
  actionLabel?: string;
  links?: { label: string; url: string }[];
  searchText?: string;
}

/**
 * Strip leading YAML frontmatter (`--- ... ---`) and optional single leading H1
 * so page layouts do not duplicate the document title beneath the page header.
 */
export function stripDocPreamble(markdown: string): string {
  const withoutFrontmatter = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  return withoutFrontmatter.replace(/^\s*#\s+[^\r\n]+(?:\r?\n)+/, '');
}

/** Convert heading text into a stable URL anchor slug. */
export function slugifyHeading(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/<[^>]+>/g, '')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-') || 'section'
  );
}

/**
 * Extract level-2 and level-3 Markdown headings with deduplicated anchor IDs.
 * Ignores `#` lines inside fenced code blocks.
 */
export function extractHeadings(markdown: string): DocHeading[] {
  const headings: DocHeading[] = [];
  const seen = new Map<string, number>();
  let inFence = false;

  for (const rawLine of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(rawLine)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = rawLine.match(/^(#{2,3})\s+(.+?)\s*#*$/);
    if (!match) continue;
    const depth = match[1].length as 2 | 3;
    const cleanText = match[2]
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .trim();
    const base = slugifyHeading(cleanText);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    const id = count === 0 ? base : `${base}-${count + 1}`;
    headings.push({ depth, text: cleanText, id });
  }

  return headings;
}

/** Compute per-category item counts including `"all"`. */
export function countCatalogCategories(items: readonly CatalogItem[]): Record<string, number> {
  const counts: Record<string, number> = { all: items.length };
  for (const item of items) {
    counts[item.category] = (counts[item.category] ?? 0) + 1;
  }
  return counts;
}

/** Filter catalog items by category (`"all"` disables) and case-insensitive search query. */
export function filterCatalogItems<T extends CatalogItem>(
  items: readonly T[],
  category: string,
  query: string
): T[] {
  const q = query.trim().toLowerCase();
  return items.filter((item) => {
    const catOk = !category || category === 'all' || item.category === category;
    if (!catOk) return false;
    if (!q) return true;
    const hay = (
      item.searchText ??
      `${item.title} ${item.slug} ${item.category} ${item.subtitle ?? ''} ${(item.badges ?? []).join(' ')}`
    ).toLowerCase();
    return hay.includes(q);
  });
}

/**
 * Rewrite a relative Markdown doc link (`../other.md#sec`) to a site route using
 * a repo-path-to-slug lookup table. Leaves external, hash, and absolute URLs untouched.
 */
export function resolveRelativeDocHref(
  rawUrl: string,
  currentDir: string,
  slugByPath: ReadonlyMap<string, string>,
  basePath = '/docs'
): string {
  if (
    !rawUrl ||
    rawUrl.startsWith('#') ||
    rawUrl.startsWith('/') ||
    /^(?:https?:|mailto:|data:|tel:)/i.test(rawUrl)
  ) {
    return rawUrl;
  }
  const match = rawUrl.match(/^([^?#]*)([?#].*)?$/);
  const urlPath = match ? match[1] : rawUrl;
  const suffix = match?.[2] ?? '';
  if (!urlPath.endsWith('.md')) return rawUrl;

  const joined = [currentDir, urlPath]
    .filter(Boolean)
    .join('/')
    .split('/');
  const stack: string[] = [];
  for (const part of joined) {
    if (!part || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  const normalized = stack.join('/');
  const slug = slugByPath.get(normalized);
  if (!slug) return rawUrl;
  const prefix = basePath.replace(/\/+$/, '');
  return `${prefix}/${slug}/${suffix}`;
}
