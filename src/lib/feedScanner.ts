/**
 * Node.js filesystem scanner for live image feeds.
 *
 * Project-agnostic: accepts any `mediaRoot`, `urlPrefix`, stream classifier,
 * and optional report resolver so consumer portals (`blender`, `seatbench`,
 * `potato-music-lab`, etc.) can back `/feed` and `/api/feed` without coupling
 * to a specific repository layout.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_FEED_IMAGE_EXTS,
  DEFAULT_FEED_MIN_BYTES,
  DEFAULT_SKIP_FEED_DIRS,
  encodeFeedSrc,
  humanizePlateLabel,
  shouldSkipFeedDirName,
  sliceFeedItems,
  sortFeedItems,
  type FeedItem,
  type FeedScanResult,
} from './feed.ts';
import { canonicalizeReportUrl } from './readState.ts';

export interface FeedReportMatch {
  reportUrl: string | null;
  reportTitle: string | null;
}

export interface FeedScanOptions {
  /** Absolute path to the root directory containing generated media files. */
  mediaRoot: string;
  /** Public URL prefix mapped to `mediaRoot` (default: `"/renders"`). */
  urlPrefix?: string;
  /** Minimum file size in bytes to include (default: 5 KB). */
  minBytes?: number;
  /** Maximum number of items returned by `scanFeedSnapshot`. */
  limit?: number;
  /** Only return items modified strictly after this epoch ms timestamp. */
  since?: number;
  /** Directory names to skip while scanning. */
  skipDirs?: ReadonlySet<string>;
  /** Allowed image file extensions (lowercase, with leading dot). */
  imageExts?: ReadonlySet<string>;
  /** Extra acronym words to keep uppercase in humanized plate labels. */
  extraUppercaseWords?: ReadonlySet<string>;
  /** Map a relative POSIX path to a stream/category ID (default: top directory or `"general"`). */
  classifyStream?: (relPath: string) => string;
  /** Optional custom report resolver for an image. */
  resolveReport?: (relPath: string, sourceDir: string) => FeedReportMatch | null;
}

function defaultClassifyStream(relPath: string): string {
  const slash = relPath.indexOf('/');
  if (slash > 0) return relPath.slice(0, slash);
  return 'general';
}

function stripHtmlTitle(rawHtml: string): string {
  const m = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return '';
  return m[1]
    .replace(/\s+/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function readHtmlTitleQuick(filePath: string): string {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(8192);
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
      return stripHtmlTitle(buf.subarray(0, bytesRead).toString('utf8'));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

function toSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\.html?$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Scan `options.mediaRoot` recursively for images and return them sorted newest-first.
 */
export function scanAllFeedImages(options: FeedScanOptions): FeedItem[] {
  const mediaRoot = path.resolve(options.mediaRoot);
  if (!fs.existsSync(mediaRoot)) {
    return [];
  }

  const urlPrefix = (options.urlPrefix ?? '/renders').replace(/\/+$/, '');
  const minBytes = options.minBytes ?? DEFAULT_FEED_MIN_BYTES;
  const skipDirs = options.skipDirs ?? DEFAULT_SKIP_FEED_DIRS;
  const imageExts = options.imageExts ?? DEFAULT_FEED_IMAGE_EXTS;
  const classifyStream = options.classifyStream ?? defaultClassifyStream;

  // Index top-level `<slug>-report.html` / `<slug>.html` files for default report resolution
  const topReportsBySlug = new Map<string, FeedReportMatch>();
  try {
    for (const entry of fs.readdirSync(mediaRoot, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const name = entry.name;
      if (name.startsWith('.') || name.startsWith('_')) continue;
      if (!/\.html?$/i.test(name)) continue;
      const slug = toSlug(name);
      const stripped = slug.replace(/-(?:report|benchmark|catalog|study|archive|index)$/i, '');
      const title =
        readHtmlTitleQuick(path.join(mediaRoot, name)) ||
        humanizePlateLabel(name.replace(/-report\.html?$/i, ''), options.extraUppercaseWords);
      const match: FeedReportMatch = {
        reportUrl: canonicalizeReportUrl(`${urlPrefix}/${name}`),
        reportTitle: title,
      };
      if (slug && !topReportsBySlug.has(slug)) topReportsBySlug.set(slug, match);
      if (stripped && !topReportsBySlug.has(stripped)) topReportsBySlug.set(stripped, match);
    }
  } catch {
    // ignore top-level scan errors
  }

  const localDirReports = new Map<string, FeedReportMatch | null>();
  const items: FeedItem[] = [];

  const registerLocalHtml = (dir: string, relPrefix: string, htmlFiles: string[]) => {
    if (!relPrefix) return;
    if (htmlFiles.length === 0) {
      localDirReports.set(relPrefix, null);
      return;
    }
    htmlFiles.sort((a, b) => a.localeCompare(b));
    const chosen = htmlFiles.find((f) => f.toLowerCase() === 'index.html') ?? htmlFiles[0];
    const title =
      readHtmlTitleQuick(path.join(dir, chosen)) ||
      humanizePlateLabel(chosen, options.extraUppercaseWords);
    localDirReports.set(relPrefix, {
      reportUrl: canonicalizeReportUrl(`${urlPrefix}/${relPrefix}/${chosen}`),
      reportTitle: title,
    });
  };

  const defaultResolveReport = (relPath: string, sourceDir: string): FeedReportMatch => {
    if (sourceDir) {
      const parts = sourceDir.split('/');
      for (let i = parts.length; i >= 1; i--) {
        const candidate = parts.slice(0, i).join('/');
        const local = localDirReports.get(candidate);
        if (local?.reportUrl) return local;
        const slug = toSlug(candidate);
        const top = topReportsBySlug.get(`${slug}-report`) ?? topReportsBySlug.get(slug);
        if (top?.reportUrl) return top;
      }
    }
    const baseSlug = toSlug(path.posix.basename(relPath).replace(/\.[^.]+$/, ''));
    if (baseSlug) {
      const top = topReportsBySlug.get(`${baseSlug}-report`) ?? topReportsBySlug.get(baseSlug);
      if (top?.reportUrl) return top;
    }
    return { reportUrl: null, reportTitle: null };
  };

  const walk = (dir: string, relPrefix: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const localHtmls: string[] = [];
    const imageFiles: string[] = [];
    const subdirs: string[] = [];

    for (const entry of entries) {
      const name = entry.name;
      if (entry.isDirectory()) {
        if (!shouldSkipFeedDirName(name, skipDirs)) subdirs.push(name);
      } else if (entry.isFile()) {
        if (name.startsWith('.') || name.startsWith('_')) continue;
        const ext = path.extname(name).toLowerCase();
        if (imageExts.has(ext)) {
          imageFiles.push(name);
        } else if (relPrefix && (ext === '.html' || ext === '.htm')) {
          localHtmls.push(name);
        }
      }
    }

    if (relPrefix) {
      registerLocalHtml(dir, relPrefix, localHtmls);
    }

    for (const name of imageFiles) {
      const fullPath = path.join(dir, name);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }
      if (stat.size < minBytes) continue;

      const relPath = relPrefix ? `${relPrefix}/${name}` : name;
      const custom = options.resolveReport?.(relPath, relPrefix);
      const report =
        custom && custom.reportUrl
          ? custom
          : defaultResolveReport(relPath, relPrefix);

      items.push({
        id: relPath,
        src: encodeFeedSrc(relPath, urlPrefix),
        mtimeMs: Math.round(stat.mtimeMs),
        sizeBytes: stat.size,
        stream: classifyStream(relPath),
        label: humanizePlateLabel(relPath, options.extraUppercaseWords),
        sourceDir: relPrefix,
        reportUrl: report.reportUrl,
        reportTitle: report.reportTitle,
      });
    }

    for (const sub of subdirs) {
      const nextRel = relPrefix ? `${relPrefix}/${sub}` : sub;
      walk(path.join(dir, sub), nextRel);
    }
  };

  walk(mediaRoot, '');
  return sortFeedItems(items);
}

/**
 * Scan `options.mediaRoot` and slice the result into a `FeedScanResult` payload
 * suitable for `/api/feed` or SSR page hydration.
 */
export function scanFeedSnapshot(
  options: FeedScanOptions,
  live = true
): FeedScanResult {
  const allItems = scanAllFeedImages(options);
  return sliceFeedItems(allItems, { limit: options.limit, since: options.since }, live);
}
