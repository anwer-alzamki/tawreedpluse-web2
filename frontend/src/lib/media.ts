const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]"]);
const MEDIA_PATH_RE = /^\/(?:images|uploads)\//i;
const CATALOG_SVG_RE = /^(\/images\/(?:categories|products)\/.+)\.svg(\?.*|#.*)?$/i;

/**
 * Resolves a media URL for browser rendering in Porter:
 * - Rewrites legacy `http://localhost:.../images|uploads/...` URLs to relative paths
 *   handled by Next.js `rewrites()` in `next.config.mjs`.
 * - Maps bundled catalog `.svg` paths to their `.png` twins so assets stay consistent
 *   with mobile URLs.
 */
export function resolveMediaUrl(url?: string | null): string | undefined {
  const value = url?.trim();
  if (!value) return undefined;
  let path = MEDIA_PATH_RE.test(value) ? value : undefined;
  if (!path && /^https?:\/\//i.test(value)) {
    try {
      const parsed = new URL(value);
      if (LOCAL_HOSTS.has(parsed.hostname.toLowerCase()) && MEDIA_PATH_RE.test(parsed.pathname)) {
        path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      }
    } catch {
      return value;
    }
  }
  if (!path) return value;
  return /^\/images\//i.test(path)
    ? path.replace(CATALOG_SVG_RE, (_m, base: string, suffix = "") => `${base}.png${suffix}`)
    : path;
}

