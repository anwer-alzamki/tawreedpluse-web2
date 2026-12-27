import { DEVELOPMENT_RATE_LIMIT, PRODUCTION_RATE_LIMIT, globalRateLimit } from './rate-limit';

describe('globalRateLimit', () => {
  it('keeps 120/min in production', () => {
    expect(globalRateLimit({ NODE_ENV: 'production' })).toBe(PRODUCTION_RATE_LIMIT);
    expect(PRODUCTION_RATE_LIMIT).toBe(120);
  });

  it('uses the higher development default outside production', () => {
    expect(globalRateLimit({ NODE_ENV: 'development' })).toBe(DEVELOPMENT_RATE_LIMIT);
    expect(globalRateLimit({})).toBe(DEVELOPMENT_RATE_LIMIT);
  });

  it('honours RATE_LIMIT_PER_MINUTE in every environment', () => {
    expect(globalRateLimit({ NODE_ENV: 'production', RATE_LIMIT_PER_MINUTE: '300' })).toBe(300);
    expect(globalRateLimit({ NODE_ENV: 'development', RATE_LIMIT_PER_MINUTE: '60' })).toBe(60);
  });

  it.each(['', ' ', 'abc', '0', '-5', '1.5'])('ignores an invalid RATE_LIMIT_PER_MINUTE %p', (value) => {
    expect(globalRateLimit({ NODE_ENV: 'production', RATE_LIMIT_PER_MINUTE: value })).toBe(PRODUCTION_RATE_LIMIT);
  });
});
