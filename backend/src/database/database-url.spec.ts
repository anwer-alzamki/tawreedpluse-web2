import { withConnectTimeout } from './database-url';

describe('withConnectTimeout', () => {
  it('appends connect_timeout to a URL with query parameters (Neon)', () => {
    expect(withConnectTimeout('postgresql://u:p@ep-x-pooler.aws.neon.tech/neondb?sslmode=require&channel_binding=require')).toBe(
      'postgresql://u:p@ep-x-pooler.aws.neon.tech/neondb?sslmode=require&channel_binding=require&connect_timeout=30',
    );
  });

  it('appends with "?" when the URL has no query string', () => {
    expect(withConnectTimeout('postgresql://localhost:5432/db', 10)).toBe('postgresql://localhost:5432/db?connect_timeout=10');
  });

  it('keeps an explicit connect_timeout', () => {
    expect(withConnectTimeout('postgresql://h/db?connect_timeout=5&sslmode=require')).toBe('postgresql://h/db?connect_timeout=5&sslmode=require');
  });

  it('passes through a missing URL', () => {
    expect(withConnectTimeout(undefined)).toBeUndefined();
  });
});
