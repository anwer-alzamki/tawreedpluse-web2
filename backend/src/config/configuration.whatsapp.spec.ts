import configuration, { validateEnv } from './configuration';

const base = { DATABASE_URL: 'postgresql://x@localhost/db', JWT_ACCESS_SECRET: 'dev-secret' };
const wa = {
  WHATSAPP_ENABLED: 'true',
  WHATSAPP_VERIFY_TOKEN: 'verify-secret-token',
  WHATSAPP_APP_SECRET: 'app-secret-value',
  WHATSAPP_ACCESS_TOKEN: 'EAAG-access-token',
  WHATSAPP_PHONE_NUMBER_ID: '123456789012345',
};

describe('WhatsApp configuration', () => {
  it('starts without WhatsApp settings when disabled or unset', () => {
    expect(() => validateEnv(base)).not.toThrow();
    expect(() => validateEnv({ ...base, WHATSAPP_ENABLED: 'false' })).not.toThrow();
  });

  it('fails fast when enabled without required secrets and never echoes secret values', () => {
    expect(() => validateEnv({ ...base, WHATSAPP_ENABLED: 'true' })).toThrow(
      /WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID/,
    );

    let msg = '';
    try {
      validateEnv({ ...base, ...wa, WHATSAPP_PHONE_NUMBER_ID: 'invalid-id' });
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toMatch(/WHATSAPP_PHONE_NUMBER_ID/);
    expect(msg).not.toContain(wa.WHATSAPP_ACCESS_TOKEN);
    expect(msg).not.toContain(wa.WHATSAPP_APP_SECRET);
  });

  it('rejects malformed processing mode, api version, or numeric ranges', () => {
    expect(() => validateEnv({ ...base, WHATSAPP_PROCESSING_MODE: 'invalid' })).toThrow(/WHATSAPP_PROCESSING_MODE/);
    expect(() => validateEnv({ ...base, WHATSAPP_API_VERSION: '21' })).toThrow(/WHATSAPP_API_VERSION/);
    expect(() => validateEnv({ ...base, WHATSAPP_GEMINI_TIMEOUT_MS: '500' })).toThrow(/WHATSAPP_GEMINI_TIMEOUT_MS/);
    expect(() => validateEnv({ ...base, WHATSAPP_MAX_PRODUCT_CARDS: '99' })).toThrow(/WHATSAPP_MAX_PRODUCT_CARDS/);
  });

  it('loads defaults cleanly when valid', () => {
    expect(() => validateEnv({ ...base, ...wa })).not.toThrow();
    const saved = { ...process.env };
    Object.assign(process.env, wa);
    delete process.env.WHATSAPP_API_VERSION;
    delete process.env.WHATSAPP_PROCESSING_MODE;
    try {
      expect(configuration().whatsapp).toMatchObject({
        enabled: true,
        sandboxMode: false,
        phoneNumberId: wa.WHATSAPP_PHONE_NUMBER_ID,
        apiVersion: 'v21.0',
        processingMode: 'auto',
        geminiTimeoutMs: 18_000,
        maxProductCards: 4,
      });
    } finally {
      process.env = saved;
    }
  });

  it('enforces production guards against sandbox TEST MODE, test recipients, and sandbox phone number IDs', () => {
    expect(() =>
      validateEnv({
        ...base,
        ...wa,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'prod-secret-at-least-32-characters-long',
        WHATSAPP_TEST_MODE: 'true',
        WHATSAPP_API_VERSION: 'v25.0',
        WHATSAPP_TEST_RECIPIENTS: '967771918046',
      }),
    ).toThrow(/forbidden in production/i);

    expect(() =>
      validateEnv({
        ...base,
        ...wa,
        VERCEL_ENV: 'production',
        WHATSAPP_SANDBOX_MODE: 'true',
        WHATSAPP_API_VERSION: 'v25.0',
        WHATSAPP_TEST_RECIPIENTS: '967771918046',
      }),
    ).toThrow(/forbidden in production/i);

    expect(() =>
      validateEnv({
        ...base,
        ...wa,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'prod-secret-at-least-32-characters-long',
        WHATSAPP_TEST_RECIPIENTS: '967771918046',
      }),
    ).toThrow(/WHATSAPP_TEST_RECIPIENTS/i);

    expect(() =>
      validateEnv({
        ...base,
        ...wa,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'prod-secret-at-least-32-characters-long',
        WHATSAPP_PHONE_NUMBER_ID: '999000111222333',
        WHATSAPP_SANDBOX_PHONE_NUMBER_ID: '999000111222333',
      }),
    ).toThrow(/cannot be used in production/i);
  });

  it('requires explicit WHATSAPP_API_VERSION and verified WHATSAPP_TEST_RECIPIENTS in test mode', () => {
    expect(() =>
      validateEnv({
        ...base,
        ...wa,
        NODE_ENV: 'development',
        WHATSAPP_TEST_MODE: 'true',
        WHATSAPP_TEST_RECIPIENTS: '967771918046',
      }),
    ).toThrow(/WHATSAPP_API_VERSION/);

    expect(() =>
      validateEnv({
        ...base,
        ...wa,
        NODE_ENV: 'development',
        WHATSAPP_TEST_MODE: 'true',
        WHATSAPP_API_VERSION: 'v25.0',
      }),
    ).toThrow(/WHATSAPP_TEST_RECIPIENTS/);

    expect(() =>
      validateEnv({
        ...base,
        ...wa,
        NODE_ENV: 'development',
        WHATSAPP_TEST_MODE: 'true',
        WHATSAPP_API_VERSION: 'v25.0',
        WHATSAPP_TEST_RECIPIENTS: '123',
      }),
    ).toThrow(/7-15 digit/);

    const validSandbox = {
      ...base,
      ...wa,
      NODE_ENV: 'development',
      WHATSAPP_TEST_MODE: 'true',
      WHATSAPP_TEST_RECIPIENTS: '+967 771 918 046',
      WHATSAPP_API_VERSION: 'v25.0',
      WHATSAPP_PHONE_NUMBER_ID: '999000111222333',
    };
    expect(() => validateEnv(validSandbox)).not.toThrow();

    const saved = { ...process.env };
    Object.assign(process.env, validSandbox);
    try {
      expect(configuration().whatsapp).toMatchObject({
        enabled: true,
        sandboxMode: true,
        testRecipients: ['967771918046'],
        apiVersion: 'v25.0',
        phoneNumberId: '999000111222333',
      });
    } finally {
      process.env = saved;
    }
  });

  it('validates SendZen config safely, requires API key, webhook secret, and SENDZEN_TEST_RECIPIENTS in sandbox mode, and never leaks secrets', () => {
    expect(() => validateEnv({ ...base, SENDZEN_ENABLED: 'false' })).not.toThrow();
    expect(() => validateEnv({ ...base, SENDZEN_ENABLED: 'true' })).toThrow(
      /SENDZEN_API_KEY, SENDZEN_WEBHOOK_SECRET/,
    );
    expect(() =>
      validateEnv({ ...base, SENDZEN_ENABLED: 'true', SENDZEN_WEBHOOK_SECRET: 'sz-webhook-secret-123' }),
    ).toThrow(/SENDZEN_API_KEY/);
    expect(() =>
      validateEnv({ ...base, SENDZEN_ENABLED: 'true', SENDZEN_API_KEY: 'sz-api-key-123' }),
    ).toThrow(/SENDZEN_WEBHOOK_SECRET/);
    expect(() =>
      validateEnv({
        ...base,
        SENDZEN_ENABLED: 'true',
        SENDZEN_API_KEY: 'sz-api-key-123',
        SENDZEN_WEBHOOK_SECRET: 'sz-webhook-secret-123',
      }),
    ).toThrow(/SENDZEN_TEST_RECIPIENTS/);
    expect(() =>
      validateEnv({
        ...base,
        SENDZEN_ENABLED: 'true',
        SENDZEN_TEST_MODE: 'true',
        SENDZEN_TEST_RECIPIENTS: '   ',
        SENDZEN_API_KEY: 'sz-api-key-123',
        SENDZEN_WEBHOOK_SECRET: 'sz-webhook-secret-123',
      }),
    ).toThrow(/SENDZEN_TEST_RECIPIENTS/);
    expect(() =>
      validateEnv({
        ...base,
        SENDZEN_TEST_MODE: 'invalid-bool',
      }),
    ).toThrow(/SENDZEN_TEST_MODE/);
    expect(() =>
      validateEnv({
        ...base,
        SENDZEN_TEST_RECIPIENTS: '967771918046,not-a-phone',
      }),
    ).toThrow(/SENDZEN_TEST_RECIPIENTS/);
    expect(() =>
      validateEnv({
        ...base,
        SENDZEN_TEST_RECIPIENTS: '967771918046,,16315551234',
      }),
    ).toThrow(/SENDZEN_TEST_RECIPIENTS/);
    expect(() =>
      validateEnv({
        ...base,
        SENDZEN_TEST_RECIPIENTS: '123',
      }),
    ).toThrow(/7-15 digit/);

    let errMsg = '';
    try {
      validateEnv({
        ...base,
        SENDZEN_ENABLED: 'true',
        SENDZEN_API_KEY: 'secret-api-key-value',
        SENDZEN_WEBHOOK_SECRET: 'secret-webhook-value',
        SENDZEN_TEST_RECIPIENTS: '16315551234',
        SENDZEN_BASE_URL: 'ftp://invalid.example.com',
      });
    } catch (err) {
      errMsg = (err as Error).message;
    }
    expect(errMsg).toMatch(/SENDZEN_BASE_URL/);
    expect(errMsg).not.toContain('secret-api-key-value');
    expect(errMsg).not.toContain('secret-webhook-value');

    const validSandboxEnv = {
      ...base,
      SENDZEN_ENABLED: 'true',
      SENDZEN_TEST_MODE: 'true',
      SENDZEN_TEST_RECIPIENTS: '+967 771 918 046, 16315551234',
      SENDZEN_API_KEY: 'sz-test-key',
      SENDZEN_WEBHOOK_SECRET: 'sz-test-secret',
    };
    expect(() => validateEnv(validSandboxEnv)).not.toThrow();

    const saved = { ...process.env };
    Object.assign(process.env, {
      ...base,
      SENDZEN_ENABLED: 'false',
      SENDZEN_TEST_RECIPIENTS: '+967 771 918 046, 16315551234',
      SENDZEN_API_KEY: 'sz-test-key',
      SENDZEN_WEBHOOK_SECRET: 'sz-test-secret',
    });
    delete process.env.SENDZEN_TEST_MODE;
    try {
      expect(configuration().sendzen).toMatchObject({
        enabled: false,
        sandboxMode: true,
        testRecipients: ['967771918046', '16315551234'],
        baseUrl: 'https://api.sendzen.io',
        processingMode: 'auto',
        requestTimeoutMs: 12_000,
      });
    } finally {
      process.env = saved;
    }

    const savedBad = { ...process.env };
    Object.assign(process.env, { ...base, SENDZEN_TEST_RECIPIENTS: 'bad-entry' });
    try {
      expect(configuration().sendzen.testRecipients).toEqual([]);
    } finally {
      process.env = savedBad;
    }
  });
});
