import configuration, { validateEnv } from './configuration';

const base = { DATABASE_URL: 'postgresql://x@localhost/db', JWT_ACCESS_SECRET: 'dev-secret' };
const ai = {
  CLOUDFLARE_AI_ENABLED: 'true',
  CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  CLOUDFLARE_API_TOKEN: 'super-secret-token',
  CLOUDFLARE_AI_MODEL: '@cf/meta/llama-4-scout-17b-16e-instruct',
};

describe('AI assistant configuration', () => {
  it('starts without any Cloudflare settings when the assistant is disabled or unset', () => {
    expect(() => validateEnv(base)).not.toThrow();
    expect(() => validateEnv({ ...base, CLOUDFLARE_AI_ENABLED: 'false' })).not.toThrow();
  });

  it('fails fast when enabled without credentials or model', () => {
    expect(() => validateEnv({ ...base, CLOUDFLARE_AI_ENABLED: 'true' })).toThrow(
      /CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, CLOUDFLARE_AI_MODEL/,
    );
    expect(() => validateEnv({ ...base, ...ai, CLOUDFLARE_AI_MODEL: '' })).toThrow(/CLOUDFLARE_AI_MODEL/);
  });

  it('rejects malformed values without echoing secrets', () => {
    const cases: Record<string, string>[] = [
      { CLOUDFLARE_ACCOUNT_ID: 'not-an-account' },
      { CLOUDFLARE_AI_MODEL: 'llama' },
      { CLOUDFLARE_API_TOKEN: 'two words' },
      { CLOUDFLARE_AI_MAX_TOKENS: '0' },
      { CLOUDFLARE_AI_MAX_TOKENS: 'lots' },
      { CLOUDFLARE_AI_TIMEOUT_MS: '500' },
      { CLOUDFLARE_AI_ENABLED: 'maybe' },
      { AI_ASSISTANT_RATE_LIMIT_PER_MINUTE: '-1' },
    ];
    for (const c of cases) {
      let message = '';
      try {
        validateEnv({ ...base, ...ai, ...c });
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).not.toBe('');
      expect(message).not.toContain('super-secret-token');
    }
  });

  it('accepts a valid configuration and applies defaults', () => {
    expect(() => validateEnv({ ...base, ...ai })).not.toThrow();
    const saved = { ...process.env };
    Object.assign(process.env, ai);
    delete process.env.CLOUDFLARE_AI_MAX_TOKENS;
    delete process.env.CLOUDFLARE_AI_TIMEOUT_MS;
    try {
      expect(configuration().ai).toMatchObject({ enabled: true, model: ai.CLOUDFLARE_AI_MODEL, maxTokens: 700, timeoutMs: 30_000 });
    } finally {
      process.env = saved;
    }
  });

  it('validates Google Gemini primary settings without leaking the API key', () => {
    expect(() => validateEnv({ ...base, GEMINI_AI_ENABLED: 'true' })).toThrow(/GEMINI_API_KEY/);
    expect(() => validateEnv({ ...base, GEMINI_AI_ENABLED: 'true', GEMINI_API_KEY: 'has spaces' })).toThrow(/GEMINI_API_KEY/);
    expect(() =>
      validateEnv({ ...base, GEMINI_AI_ENABLED: 'true', GEMINI_API_KEY: 'AQ.secret-key', GEMINI_AI_MODEL: 'bad model!' }),
    ).toThrow(/GEMINI_AI_MODEL/);
    expect(() => validateEnv({ ...base, GEMINI_AI_ENABLED: 'true', GEMINI_API_KEY: 'AQ.secret-key', GEMINI_AI_MAX_TOKENS: '0' })).toThrow(
      /GEMINI_AI_MAX_TOKENS/,
    );
    expect(() => validateEnv({ ...base, GEMINI_AI_ENABLED: 'true', GEMINI_API_KEY: 'AQ.secret-key', GEMINI_PROJECT_NUMBER: 'abc' })).toThrow(
      /GEMINI_PROJECT_NUMBER/,
    );

    const saved = { ...process.env };
    process.env.GEMINI_AI_ENABLED = 'true';
    process.env.GEMINI_API_KEY = 'AQ.secret-key';
    process.env.GEMINI_PROJECT = 'projects/741426337206';
    delete process.env.GEMINI_PROJECT_NUMBER;
    delete process.env.GEMINI_AI_MODEL;
    delete process.env.GEMINI_AI_MAX_TOKENS;
    delete process.env.GEMINI_AI_BASE_URL;
    try {
      expect(configuration().ai.gemini).toMatchObject({
        enabled: true,
        project: 'projects/741426337206',
        projectNumber: '741426337206',
        model: 'gemini-flash-lite-latest',
        maxTokens: 1024,
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      });

      delete process.env.GEMINI_PROJECT;
      process.env.GEMINI_PROJECT_NUMBER = '741426337206';
      expect(configuration().ai.gemini).toMatchObject({
        project: 'projects/741426337206',
        projectNumber: '741426337206',
      });
    } finally {
      process.env = saved;
    }
  });
});
