export const BROWSER_START_URL = 'rpl://browser';

/**
 * Exact Flutter smart URL resolution rules (docs/FLUTTER_PARITY_SPEC.md §6.1):
 * - Empty or `rpl://browser` -> Start Page
 * - `http://` or `https://` -> as-is
 * - `localhost` / `127.0.0.1` / `0.0.0.0` -> prepend `http://`
 * - Domain containing `.` without spaces -> prepend `https://`
 * - Anything else -> Google search query
 */
export function resolveBrowserUrl(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.toLowerCase() === BROWSER_START_URL) {
    return BROWSER_START_URL;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/.*)?$/i.test(trimmed)) {
    return `http://${trimmed}`;
  }

  if (trimmed.includes('.') && !trimmed.includes(' ')) {
    return `https://${trimmed}`;
  }

  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

export function isLocalServerUrl(url: string): boolean {
  return /^http:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(url);
}

export function extractRequestName(url: string): string {
  try {
    const parsed = new URL(url, 'http://localhost');
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    return last ? `${last}${parsed.search}` : parsed.pathname || url;
  } catch {
    return url;
  }
}

export function matchesNetworkFilter(
  req: { contentType: string; url: string; resourceType: string },
  filter: string,
): boolean {
  if (filter === 'all') return true;
  const ct = req.contentType.toLowerCase();
  const url = req.url.toLowerCase();
  switch (filter) {
    case 'fetch':
      return (
        req.resourceType === 'fetch' ||
        req.resourceType === 'xhr' ||
        ct.includes('json') ||
        ct.includes('xml')
      );
    case 'doc':
      return ct.includes('html');
    case 'css':
      return ct.includes('css') || url.endsWith('.css');
    case 'js':
      return ct.includes('javascript') || url.endsWith('.js');
    case 'img':
      return ct.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|ico)(\?|$)/.test(url);
    case 'media':
      return ct.startsWith('audio/') || ct.startsWith('video/');
    default:
      return true;
  }
}
