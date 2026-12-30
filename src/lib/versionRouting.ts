export type VersionMode = 'state' | 'diff';

export interface ParsedVersionRoute {
  currentId: string;
  compareId: string;
  mode: VersionMode;
}

export function normalizeBasePath(basePath: string): string {
  const trimmed = basePath.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '/') return '';
  return trimmed;
}

export function parseVersionRoute(
  pathname: string,
  search: string,
  basePath: string,
  validIds: ReadonlySet<string>
): ParsedVersionRoute {
  const params = new URLSearchParams(search);
  const normBase = normalizeBasePath(basePath);

  let currentId = '';
  if (normBase && pathname.startsWith(`${normBase}/`)) {
    const rest = pathname.slice(normBase.length + 1);
    const segment = rest.split('/')[0] || '';
    if (segment) {
      let decoded = segment;
      try {
        decoded = decodeURIComponent(segment);
      } catch {
        decoded = segment;
      }
      if (validIds.has(decoded)) {
        currentId = decoded;
      }
    }
  }

  if (!currentId) {
    const paramV = params.get('v');
    if (paramV && validIds.has(paramV)) {
      currentId = paramV;
    }
  }

  const paramCmp = params.get('compare');
  const compareId = paramCmp && validIds.has(paramCmp) ? paramCmp : '';
  const mode: VersionMode = params.get('mode') === 'diff' ? 'diff' : 'state';

  return { currentId, compareId, mode };
}

export function buildVersionUrl(
  pathname: string,
  basePath: string,
  currentId: string,
  compareId: string,
  mode: VersionMode
): string {
  const normBase = normalizeBasePath(basePath);
  const nextParams = new URLSearchParams();

  if (normBase) {
    if (compareId) nextParams.set('compare', compareId);
    if (mode === 'diff') nextParams.set('mode', 'diff');
    const qs = nextParams.toString();
    const pathPart = currentId ? `${normBase}/${encodeURIComponent(currentId)}/` : `${normBase}/`;
    return qs ? `${pathPart}?${qs}` : pathPart;
  }

  if (currentId) nextParams.set('v', currentId);
  if (compareId) nextParams.set('compare', compareId);
  if (mode === 'diff') nextParams.set('mode', 'diff');
  const qs = nextParams.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}
