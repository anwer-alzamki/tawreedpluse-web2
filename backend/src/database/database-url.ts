/** Seconds Prisma waits to open a connection; Prisma's default (5s) is shorter than a Neon cold start. */
export const CONNECT_TIMEOUT_SECONDS = 30;

/**
 * Adds `connect_timeout` to a Postgres URL unless it already sets one.
 *
 * Neon suspends idle computes (scale to zero) and wakes them on the next connection. Waking plus
 * the TLS handshake can exceed Prisma's 5s default, which surfaces as P1001 "Can't reach database
 * server" (https://neon.com/docs/connect/connection-errors). Applied in code so that
 * `neon env pull`, which rewrites DATABASE_URL, cannot drop it.
 */
export function withConnectTimeout(url: string | undefined, seconds = CONNECT_TIMEOUT_SECONDS): string | undefined {
  if (!url) return url;
  if (/[?&]connect_timeout=/.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}connect_timeout=${seconds}`;
}
