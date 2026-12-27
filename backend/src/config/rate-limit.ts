/** Default requests per minute per client IP in production (routes with their own @Throttle keep theirs). */
export const PRODUCTION_RATE_LIMIT = 120;
/**
 * Default outside production. Locally every client (iOS simulator, Android emulator, admin panel,
 * Swagger, curl) reaches the API from the same loopback IP and shares one bucket, and each hot
 * restart of the app replays its whole home screen, so 120/min is used up within seconds.
 */
export const DEVELOPMENT_RATE_LIMIT = 1000;

/** Global rate limit: RATE_LIMIT_PER_MINUTE when set to a positive number, otherwise the environment default. */
export function globalRateLimit(env: NodeJS.ProcessEnv = process.env): number {
  const configured = Number(env.RATE_LIMIT_PER_MINUTE);
  if (env.RATE_LIMIT_PER_MINUTE?.trim() && Number.isInteger(configured) && configured > 0) return configured;
  return (env.NODE_ENV ?? 'development') === 'production' ? PRODUCTION_RATE_LIMIT : DEVELOPMENT_RATE_LIMIT;
}
