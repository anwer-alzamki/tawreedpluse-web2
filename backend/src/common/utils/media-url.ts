const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);
const MEDIA_PATH_RE = /^\/(?:images|uploads)\//i;
const CATALOG_SVG_RE = /^(\/images\/(?:categories|products)\/.+)\.svg(\?.*|#.*)?$/i;

export const MEDIA_RESPONSE_KEYS = new Set([
  'url',
  'image',
  'imageUrl',
  'imageUrlAr',
  'logo',
  'logoUrl',
  'avatar',
  'receiptUrl',
  'baseImageUrl',
  'thumbnailUrl',
  'skinMaskUrl',
  'matteMaskUrl',
  'highlightMaskUrl',
]);

export interface MediaUrlOptions {
  publicUrl?: string;
  mediaBaseUrl?: string;
}

/** Resolves the public origin for this API process, honouring Vercel URL env vars over loopback PUBLIC_URL or localhost fallback. */
export function resolvePublicUrl(env: NodeJS.ProcessEnv, port: number): string {
  const explicit = env.PUBLIC_URL?.trim();
  const vercel = env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || env.VERCEL_URL?.trim();
  if (explicit) {
    let isLoopback = false;
    try {
      isLoopback = LOCAL_HOSTS.has(new URL(explicit).hostname.toLowerCase());
    } catch {
      isLoopback = false;
    }
    if (!isLoopback || !vercel) return explicit.replace(/\/$/, '');
  }
  if (vercel) return (vercel.startsWith('http') ? vercel : `https://${vercel}`).replace(/\/$/, '');
  return `http://localhost:${port}`;
}

/** Derives the anonymous GET base URL for an S3-compatible bucket (explicit CDN URL, path-style endpoint, or AWS S3). */
export function resolveS3PublicUrl(cfg: {
  bucket?: string;
  endpoint?: string;
  publicUrl?: string;
  forcePathStyle?: boolean;
}): string | undefined {
  const explicit = cfg.publicUrl?.trim();
  if (explicit) return explicit.replace(/\/$/, '');
  const bucket = cfg.bucket?.trim();
  if (!bucket) return undefined;
  const endpoint = cfg.endpoint?.trim();
  if (endpoint && cfg.forcePathStyle !== false) {
    return `${endpoint.replace(/\/$/, '')}/${bucket}`;
  }
  return `https://${bucket}.s3.amazonaws.com`;
}

/** Extracts the bucket name from a path-style public URL when it shares the configured S3 endpoint origin. */
export function inferS3BucketFromPublicUrl(publicUrl?: string, endpoint?: string): string | undefined {
  const pub = publicUrl?.trim().replace(/\/+$/, '');
  const ep = endpoint?.trim().replace(/\/+$/, '');
  if (!pub || !ep) return undefined;
  const prefix = `${ep}/`;
  if (!pub.toLowerCase().startsWith(prefix.toLowerCase())) return undefined;
  const segment = pub.slice(prefix.length).split(/[/?#]/)[0]?.trim();
  return segment || undefined;
}

function extractLocalMediaPath(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (MEDIA_PATH_RE.test(value)) return value;
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const parsed = new URL(value);
    if (!LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    if (!MEDIA_PATH_RE.test(parsed.pathname)) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

/**
 * Rewrites local loopback (`/images/...`, `/uploads/...` or `http://localhost:.../images|uploads/...`)
 * URLs onto the active public API or object-storage base URL, and switches bundled `.svg` catalog
 * artwork onto its `.png` twin so Flutter mobile clients can decode it natively.
 */
export function normalizeMediaUrl(url: string, opts: MediaUrlOptions): string;
export function normalizeMediaUrl(url: null | undefined, opts: MediaUrlOptions): null;
export function normalizeMediaUrl(url: string | null | undefined, opts: MediaUrlOptions): string | null;
export function normalizeMediaUrl(url: string | null | undefined, opts: MediaUrlOptions): string | null {
  if (!url) return url ?? null;
  const localPath = extractLocalMediaPath(url);
  if (!localPath) return url;

  const isCatalogImage = /^\/images\//i.test(localPath);
  const rewrittenPath = isCatalogImage
    ? localPath.replace(CATALOG_SVG_RE, (_m, base: string, suffix = '') => `${base}.png${suffix}`)
    : localPath;

  const targetBase = (isCatalogImage ? opts.mediaBaseUrl || opts.publicUrl : opts.publicUrl)?.replace(/\/$/, '');
  if (!targetBase) return rewrittenPath === localPath ? url : url.replace(localPath, rewrittenPath);
  return `${targetBase}${rewrittenPath}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Recursively normalizes known media URL fields across plain response objects and arrays. */
export function normalizeMediaTree<T>(value: T, opts: MediaUrlOptions): T {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const normalized = normalizeMediaTree(item, opts);
      if (normalized !== item) changed = true;
      return normalized;
    });
    return (changed ? next : value) as T;
  }
  if (!isPlainRecord(value)) return value;

  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (typeof val === 'string' && MEDIA_RESPONSE_KEYS.has(key)) {
      const normalized = normalizeMediaUrl(val, opts);
      if (normalized !== val) changed = true;
      next[key] = normalized;
    } else {
      const normalized = normalizeMediaTree(val, opts);
      if (normalized !== val) changed = true;
      next[key] = normalized;
    }
  }
  return (changed ? next : value) as T;
}

