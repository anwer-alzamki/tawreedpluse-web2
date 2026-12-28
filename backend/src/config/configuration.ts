import { inferS3BucketFromPublicUrl, resolvePublicUrl, resolveS3PublicUrl } from '../common/utils/media-url';

/**
 * Typed application configuration. Values come exclusively from environment
 * variables (see .env.example); secrets are never hard-coded.
 */
export interface AppConfig {
  nodeEnv: string;
  port: number;
  publicUrl: string;
  corsOrigins: string[];
  jwt: {
    accessSecret: string;
    accessTtl: string;
    refreshTtlDays: number;
  };
  bcryptRounds: number;
  redisUrl?: string;
  storage: {
    driver: 'local' | 's3' | 'database';
    localDir: string;
    maxFileSizeMb: number;
    s3: {
      bucket?: string;
      region?: string;
      endpoint?: string;
      accessKeyId?: string;
      secretAccessKey?: string;
      publicUrl?: string;
      forcePathStyle: boolean;
    };
  };
  mail: {
    host?: string;
    port: number;
    secure: boolean;
    user?: string;
    pass?: string;
    from: string;
    resetUrl: string;
  };
  firebase: {
    serviceAccount?: string;
  };
  swaggerEnabled: boolean;
  ai: AiConfig;
  whatsapp: WhatsAppConfig;
  sendzen: SendZenConfig;
  wholesale: WholesaleConfig;
}

export interface WholesaleConfig {
  hidePublicPrices: boolean;
  autoQualify: boolean;
}

/** SendZen WhatsApp Business API integration. Server-side only: never returned by any API. */
export interface SendZenConfig {
  enabled: boolean;
  sandboxMode: boolean;
  testRecipients: string[];
  apiKey: string;
  webhookSecret: string;
  baseUrl: string;
  fromNumber?: string;
  processingMode: 'auto' | 'inline' | 'queue';
  requestTimeoutMs: number;
}

/** WhatsApp Business Cloud API & Gemini Commerce integration. Server-side only. */
export interface WhatsAppConfig {
  enabled: boolean;
  autoReplyEnabled: boolean;
  sandboxMode: boolean;
  testRecipients: string[];
  sandboxPhoneNumberIds: string[];
  verifyToken: string;
  appSecret: string;
  accessToken: string;
  phoneNumberId: string;
  businessAccountId?: string;
  apiVersion: string;
  graphBaseUrl: string;
  processingMode: 'auto' | 'inline' | 'queue';
  geminiModel: string;
  geminiTimeoutMs: number;
  geminiMaxTokens: number;
  maxToolRounds: number;
  maxProductCards: number;
  rateLimitPerMinute: number;
  rateLimitPerDay: number;
}

/** Google Gemini API configuration. Server-side only: never returned by any API. */
export interface GeminiAiConfig {
  enabled: boolean;
  apiKey: string;
  project?: string;
  projectNumber?: string;
  model: string;
  maxTokens: number;
  timeoutMs: number;
  /** Gemini REST API base; only overridden for Vertex Express / tests. */
  baseUrl: string;
}

/** AI Beauty Assistant (Gemini + Cloudflare Workers AI). Server-side only: never returned by any API. */
export interface AiConfig {
  enabled: boolean;
  fallback: boolean;
  accountId: string;
  apiToken: string;
  model: string;
  maxTokens: number;
  timeoutMs: number;
  /** Cloudflare REST API base; only overridden in tests. */
  baseUrl: string;
  rateLimitPerMinute: number;
  rateLimitPerDay: number;
  gemini: GeminiAiConfig;
}

const REQUIRED = ['DATABASE_URL', 'JWT_ACCESS_SECRET'] as const;

/** Numeric env vars of the AI assistant: [name, min, max]. Unset or empty means "use the default". */
const AI_INT_RANGES: [string, number, number][] = [
  ['CLOUDFLARE_AI_MAX_TOKENS', 50, 4096],
  ['CLOUDFLARE_AI_TIMEOUT_MS', 1_000, 120_000],
  ['GEMINI_AI_MAX_TOKENS', 50, 8192],
  ['GEMINI_AI_TIMEOUT_MS', 1_000, 120_000],
  ['AI_ASSISTANT_RATE_LIMIT_PER_MINUTE', 1, 1_000],
  ['AI_ASSISTANT_RATE_LIMIT_PER_DAY', 1, 100_000],
  ['WHATSAPP_GEMINI_TIMEOUT_MS', 1_000, 120_000],
  ['WHATSAPP_GEMINI_MAX_TOKENS', 100, 8192],
  ['WHATSAPP_MAX_TOOL_ROUNDS', 1, 10],
  ['WHATSAPP_MAX_PRODUCT_CARDS', 1, 10],
  ['WHATSAPP_RATE_LIMIT_PER_MINUTE', 1, 1_000],
  ['WHATSAPP_RATE_LIMIT_PER_DAY', 1, 100_000],
  ['SENDZEN_TIMEOUT_MS', 1_000, 120_000],
];

export function validateEnv(env: Record<string, unknown>): Record<string, unknown> {
  const missing = REQUIRED.filter((k) => !env[k] || String(env[k]).trim() === '');
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
  const secret = String(env.JWT_ACCESS_SECRET);
  if (env.NODE_ENV === 'production' && secret.length < 32) {
    throw new Error('JWT_ACCESS_SECRET must be at least 32 characters in production');
  }
  validateAiEnv(env);
  validateWhatsAppEnv(env);
  validateSendZenEnv(env);
  return env;
}

export function parseWaRecipientList(raw: string | undefined): string[] {
  if (!raw) return [];
  const unique = new Set<string>();
  for (const part of raw.split(/[,;]+/)) {
    const digits = part.replace(/\D/g, '');
    if (digits) unique.add(digits);
  }
  return [...unique];
}

/** Fails startup on a broken WhatsApp integration configuration without leaking secrets. */
export function validateWhatsAppEnv(env: Record<string, unknown>): void {
  const str = (k: string) => (env[k] === undefined || env[k] === null ? '' : String(env[k]).trim());
  const rawEnabled = str('WHATSAPP_ENABLED').toLowerCase();
  if (rawEnabled && !['1', 'true', 'yes', 'on', '0', 'false', 'no', 'off'].includes(rawEnabled)) {
    throw new Error('WHATSAPP_ENABLED must be true or false');
  }
  for (const key of ['WHATSAPP_AUTO_REPLY_ENABLED', 'WHATSAPP_TEST_MODE', 'WHATSAPP_SANDBOX_MODE'] as const) {
    const rawFlag = str(key).toLowerCase();
    if (rawFlag && !['1', 'true', 'yes', 'on', '0', 'false', 'no', 'off'].includes(rawFlag)) {
      throw new Error(`${key} must be true or false`);
    }
  }
  const sandboxMode = bool(str('WHATSAPP_TEST_MODE') || str('WHATSAPP_SANDBOX_MODE'), false);
  const isProduction =
    str('NODE_ENV').toLowerCase() === 'production' || str('VERCEL_ENV').toLowerCase() === 'production';

  if (isProduction && sandboxMode) {
    throw new Error('WhatsApp sandbox TEST MODE (WHATSAPP_TEST_MODE=true) is forbidden in production');
  }
  if (isProduction && str('WHATSAPP_TEST_RECIPIENTS')) {
    throw new Error('WHATSAPP_TEST_RECIPIENTS cannot be set in production');
  }

  const sandboxPhoneIds = new Set<string>([
    ...parseWaRecipientList(str('WHATSAPP_SANDBOX_PHONE_NUMBER_ID')),
    ...parseWaRecipientList(str('WHATSAPP_SANDBOX_PHONE_NUMBER_IDS')),
  ]);
  const configuredPhoneId = str('WHATSAPP_PHONE_NUMBER_ID');
  if (isProduction && bool(rawEnabled, false) && configuredPhoneId && sandboxPhoneIds.has(configuredPhoneId)) {
    throw new Error('Sandbox test WHATSAPP_PHONE_NUMBER_ID cannot be used in production');
  }

  const mode = str('WHATSAPP_PROCESSING_MODE').toLowerCase();
  if (mode && !['auto', 'inline', 'queue'].includes(mode)) {
    throw new Error('WHATSAPP_PROCESSING_MODE must be auto, inline, or queue');
  }
  const apiVer = str('WHATSAPP_API_VERSION');
  if (apiVer && !/^v\d+\.\d+$/.test(apiVer)) {
    throw new Error('WHATSAPP_API_VERSION must match format v25.0');
  }
  if (!bool(rawEnabled, false)) return;

  if (sandboxMode) {
    if (!apiVer) {
      throw new Error('WHATSAPP_TEST_MODE=true requires an explicit WHATSAPP_API_VERSION');
    }
    const recipients = parseWaRecipientList(str('WHATSAPP_TEST_RECIPIENTS'));
    if (!recipients.length) {
      throw new Error('WHATSAPP_TEST_MODE=true requires at least one verified test number in WHATSAPP_TEST_RECIPIENTS');
    }
    const invalid = recipients.filter((r) => r.length < 7 || r.length > 15);
    if (invalid.length) {
      throw new Error('WHATSAPP_TEST_RECIPIENTS entries must be valid 7-15 digit E.164 phone numbers');
    }
  }

  const requiredWa = ['WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID'].filter(
    (k) => !str(k),
  );
  if (requiredWa.length) {
    throw new Error(`WHATSAPP_ENABLED=true requires ${requiredWa.join(', ')} (or set WHATSAPP_ENABLED=false)`);
  }
  if (/\s/.test(str('WHATSAPP_ACCESS_TOKEN'))) throw new Error('WHATSAPP_ACCESS_TOKEN must not contain whitespace');
  if (/\s/.test(str('WHATSAPP_APP_SECRET'))) throw new Error('WHATSAPP_APP_SECRET must not contain whitespace');
  if (!/^\d{5,32}$/.test(configuredPhoneId)) {
    throw new Error('WHATSAPP_PHONE_NUMBER_ID must be numeric');
  }
}

export function parseStrictSendZenAllowlist(raw: string | undefined): { valid: boolean; recipients: string[] } {
  if (!raw || !raw.trim()) return { valid: true, recipients: [] };
  const parts = raw.split(',').map((p) => p.trim());
  const unique = new Set<string>();
  for (const part of parts) {
    if (!part) return { valid: false, recipients: [] };
    if (!/^\+?[\d\s()-]+$/.test(part)) return { valid: false, recipients: [] };
    const digits = part.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) return { valid: false, recipients: [] };
    unique.add(digits);
  }
  return { valid: true, recipients: [...unique] };
}

/** Fails startup on a broken SendZen WhatsApp integration configuration without leaking secrets. */
export function validateSendZenEnv(env: Record<string, unknown>): void {
  const str = (k: string) => (env[k] === undefined || env[k] === null ? '' : String(env[k]).trim());
  const rawEnabled = str('SENDZEN_ENABLED').toLowerCase();
  if (rawEnabled && !['1', 'true', 'yes', 'on', '0', 'false', 'no', 'off'].includes(rawEnabled)) {
    throw new Error('SENDZEN_ENABLED must be true or false');
  }
  const rawTestMode = str('SENDZEN_TEST_MODE').toLowerCase();
  if (rawTestMode && !['1', 'true', 'yes', 'on', '0', 'false', 'no', 'off'].includes(rawTestMode)) {
    throw new Error('SENDZEN_TEST_MODE must be true or false');
  }
  const sandboxMode = bool(rawTestMode || undefined, true);

  const allowlist = parseStrictSendZenAllowlist(str('SENDZEN_TEST_RECIPIENTS'));
  if (!allowlist.valid) {
    throw new Error('SENDZEN_TEST_RECIPIENTS entries must be comma-separated valid 7-15 digit E.164 phone numbers');
  }

  const mode = str('SENDZEN_PROCESSING_MODE').toLowerCase();
  if (mode && !['auto', 'inline', 'queue'].includes(mode)) {
    throw new Error('SENDZEN_PROCESSING_MODE must be auto, inline, or queue');
  }

  const baseUrl = str('SENDZEN_BASE_URL');
  if (baseUrl && !/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/.*)?$/i.test(baseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(?::\d+)?(?:\/.*)?$/i.test(baseUrl)) {
    throw new Error('SENDZEN_BASE_URL must be a valid HTTPS URL (or http://localhost for local tests)');
  }

  const fromNumber = str('SENDZEN_FROM_NUMBER').replace(/\D/g, '');
  if (str('SENDZEN_FROM_NUMBER') && !/^[1-9][0-9]{0,3}[1-9][0-9]{9}$/.test(fromNumber) && !/^\d{7,15}$/.test(fromNumber)) {
    throw new Error('SENDZEN_FROM_NUMBER must be a valid numeric E.164 phone number without +');
  }

  if (!bool(rawEnabled, false)) return;

  const missingSendZen = ['SENDZEN_API_KEY', 'SENDZEN_WEBHOOK_SECRET'].filter((k) => !str(k));
  if (missingSendZen.length) {
    throw new Error(`SENDZEN_ENABLED=true requires ${missingSendZen.join(', ')} (or set SENDZEN_ENABLED=false)`);
  }
  if (/\s/.test(str('SENDZEN_API_KEY'))) throw new Error('SENDZEN_API_KEY must not contain whitespace');
  if (/\s/.test(str('SENDZEN_WEBHOOK_SECRET'))) throw new Error('SENDZEN_WEBHOOK_SECRET must not contain whitespace');

  if (sandboxMode && allowlist.recipients.length === 0) {
    throw new Error('SENDZEN_ENABLED=true in sandbox mode requires at least one valid number in SENDZEN_TEST_RECIPIENTS');
  }
}

/** Fails startup on a broken AI assistant configuration. Error messages never include secret values. */
export function validateAiEnv(env: Record<string, unknown>): void {
  const str = (k: string) => (env[k] === undefined || env[k] === null ? '' : String(env[k]).trim());
  for (const [key, min, max] of AI_INT_RANGES) {
    const raw = str(key);
    if (!raw) continue;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${key} must be an integer between ${min} and ${max}`);
  }
  const validateFlag = (key: string): boolean => {
    const raw = str(key).toLowerCase();
    if (raw && !['1', 'true', 'yes', 'on', '0', 'false', 'no', 'off'].includes(raw)) {
      throw new Error(`${key} must be true or false`);
    }
    return bool(raw, false);
  };

  if (validateFlag('CLOUDFLARE_AI_ENABLED')) {
    const missingAi = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_AI_MODEL'].filter((k) => !str(k));
    if (missingAi.length) {
      throw new Error(`CLOUDFLARE_AI_ENABLED=true requires ${missingAi.join(', ')} (or set CLOUDFLARE_AI_ENABLED=false)`);
    }
    if (!/^[0-9a-f]{32}$/i.test(str('CLOUDFLARE_ACCOUNT_ID'))) {
      throw new Error('CLOUDFLARE_ACCOUNT_ID must be the 32-character hexadecimal Cloudflare account id');
    }
    if (/\s/.test(str('CLOUDFLARE_API_TOKEN'))) throw new Error('CLOUDFLARE_API_TOKEN must not contain whitespace');
    if (!/^@[\w.-]+\/[\w.-]+\/[\w.:-]+$/.test(str('CLOUDFLARE_AI_MODEL'))) {
      throw new Error('CLOUDFLARE_AI_MODEL must be a Workers AI model name such as @cf/meta/llama-4-scout-17b-16e-instruct');
    }
  }

  if (validateFlag('GEMINI_AI_ENABLED')) {
    const apiKey = str('GEMINI_API_KEY') || str('GOOGLE_API_KEY');
    if (!apiKey) {
      throw new Error('GEMINI_AI_ENABLED=true requires GEMINI_API_KEY (or set GEMINI_AI_ENABLED=false)');
    }
    if (/\s/.test(apiKey)) throw new Error('GEMINI_API_KEY must not contain whitespace');
    const model = str('GEMINI_AI_MODEL');
    if (model && !/^(?:models\/)?[a-z0-9][a-z0-9._-]+$/i.test(model)) {
      throw new Error('GEMINI_AI_MODEL must be a Gemini model identifier such as gemini-flash-lite-latest');
    }
    const projectNum = str('GEMINI_PROJECT_NUMBER') || str('GOOGLE_CLOUD_PROJECT_NUMBER');
    if (projectNum && !/^\d+$/.test(projectNum)) {
      throw new Error('GEMINI_PROJECT_NUMBER must be numeric');
    }
  }
}

function bool(v: string | undefined, def: boolean): boolean {
  return v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

const int = (v: string | undefined, def: number) => (v && v.trim() ? parseInt(v, 10) : def);

function cleanEnv(v: string | undefined): string | undefined {
  if (!v) return undefined;
  let trimmed = v.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed || undefined;
}

export default (): AppConfig => {
  const e = process.env;
  const port = parseInt(e.PORT ?? '4000', 10);
  const s3Endpoint =
    (cleanEnv(e.S3_ENDPOINT) || cleanEnv(e.AWS_ENDPOINT_URL_S3) || cleanEnv(e.AWS_ENDPOINT_URL))?.replace(/\/$/, '') || undefined;
  const s3PublicInput = cleanEnv(e.S3_PUBLIC_URL);
  const s3Bucket =
    cleanEnv(e.S3_BUCKET) ||
    cleanEnv(e.AWS_S3_BUCKET) ||
    cleanEnv(e.S3_BUCKET_NAME) ||
    cleanEnv(e.AWS_S3_BUCKET_NAME) ||
    cleanEnv(e.STORAGE_BUCKET) ||
    cleanEnv(e.NEON_STORAGE_BUCKET) ||
    inferS3BucketFromPublicUrl(s3PublicInput, s3Endpoint) ||
    undefined;
  const s3AccessKeyId = cleanEnv(e.S3_ACCESS_KEY_ID) || cleanEnv(e.AWS_ACCESS_KEY_ID);
  const s3SecretAccessKey = cleanEnv(e.S3_SECRET_ACCESS_KEY) || cleanEnv(e.AWS_SECRET_ACCESS_KEY);
  const s3ForcePathStyle = bool(cleanEnv(e.S3_FORCE_PATH_STYLE), true);
  const s3PublicUrl = resolveS3PublicUrl({
    bucket: s3Bucket,
    endpoint: s3Endpoint,
    publicUrl: s3PublicInput,
    forcePathStyle: s3ForcePathStyle,
  });
  const storageDriverRaw = cleanEnv(e.STORAGE_DRIVER)?.toLowerCase();
  const hasS3Config = Boolean(s3AccessKeyId && s3SecretAccessKey && (s3Bucket || s3Endpoint));
  const isServerless = Boolean(e.VERCEL || e.VERCEL_ENV || e.AWS_LAMBDA_FUNCTION_NAME);
  const driver: 'local' | 's3' | 'database' =
    storageDriverRaw === 's3'
      ? 's3'
      : storageDriverRaw === 'database'
        ? 'database'
        : storageDriverRaw === 'local' && !isServerless
          ? 'local'
          : hasS3Config
            ? 's3'
            : isServerless
              ? 'database'
              : 'local';

  const geminiProjectRaw = (e.GEMINI_PROJECT || e.GOOGLE_CLOUD_PROJECT)?.trim() || undefined;
  const geminiProjectNumber =
    (e.GEMINI_PROJECT_NUMBER || e.GOOGLE_CLOUD_PROJECT_NUMBER)?.trim() ||
    geminiProjectRaw?.match(/^projects\/(\d+)$/)?.[1] ||
    undefined;
  const geminiProject = geminiProjectRaw || (geminiProjectNumber ? `projects/${geminiProjectNumber}` : undefined);

  return {
    nodeEnv: e.NODE_ENV ?? 'development',
    port,
    publicUrl: resolvePublicUrl(e, port),
    corsOrigins: (e.CORS_ORIGIN ?? 'http://localhost:3001')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    jwt: {
      accessSecret: e.JWT_ACCESS_SECRET ?? '',
      accessTtl: e.JWT_ACCESS_TTL ?? '15m',
      refreshTtlDays: parseInt(e.JWT_REFRESH_TTL_DAYS ?? '30', 10),
    },
    bcryptRounds: parseInt(e.BCRYPT_ROUNDS ?? '12', 10),
    redisUrl: e.REDIS_URL || undefined,
    storage: {
      driver,
      localDir: e.UPLOAD_DIR ?? 'uploads',
      maxFileSizeMb: parseInt(e.UPLOAD_MAX_MB ?? '5', 10),
      s3: {
        bucket: s3Bucket,
        region: cleanEnv(e.S3_REGION) || cleanEnv(e.AWS_REGION) || 'auto',
        endpoint: s3Endpoint,
        accessKeyId: s3AccessKeyId,
        secretAccessKey: s3SecretAccessKey,
        publicUrl: s3PublicUrl,
        forcePathStyle: s3ForcePathStyle,
      },
    },
    mail: {
      host: e.SMTP_HOST || undefined,
      port: parseInt(e.SMTP_PORT ?? '587', 10),
      secure: bool(e.SMTP_SECURE, false),
      user: e.SMTP_USER,
      pass: e.SMTP_PASS,
      from: e.MAIL_FROM ?? 'Tawreed Plus <no-reply@tawreedpluse.ye>',
      resetUrl: e.PASSWORD_RESET_URL ?? 'tawreed://reset-password',
    },
    firebase: {
      serviceAccount: e.FIREBASE_SERVICE_ACCOUNT || undefined,
    },
    swaggerEnabled: bool(e.SWAGGER_ENABLED, true),
    ai: {
      enabled: bool(e.CLOUDFLARE_AI_ENABLED, false),
      fallback: bool(e.CLOUDFLARE_AI_FALLBACK, e.NODE_ENV !== 'test'),
      accountId: (e.CLOUDFLARE_ACCOUNT_ID ?? '').trim(),
      apiToken: (e.CLOUDFLARE_API_TOKEN ?? '').trim(),
      model: (e.CLOUDFLARE_AI_MODEL ?? '').trim(),
      maxTokens: int(e.CLOUDFLARE_AI_MAX_TOKENS, 700),
      timeoutMs: int(e.CLOUDFLARE_AI_TIMEOUT_MS, 30_000),
      baseUrl: 'https://api.cloudflare.com/client/v4',
      rateLimitPerMinute: int(e.AI_ASSISTANT_RATE_LIMIT_PER_MINUTE, 6),
      rateLimitPerDay: int(e.AI_ASSISTANT_RATE_LIMIT_PER_DAY, 60),
      gemini: {
        enabled: bool(e.GEMINI_AI_ENABLED, false),
        apiKey: (e.GEMINI_API_KEY || e.GOOGLE_API_KEY || '').trim(),
        project: geminiProject,
        projectNumber: geminiProjectNumber,
        model: (e.GEMINI_AI_MODEL || 'gemini-flash-lite-latest').trim().replace(/^models\//, ''),
        maxTokens: int(e.GEMINI_AI_MAX_TOKENS, int(e.CLOUDFLARE_AI_MAX_TOKENS, 1024)),
        timeoutMs: int(e.GEMINI_AI_TIMEOUT_MS, int(e.CLOUDFLARE_AI_TIMEOUT_MS, 30_000)),
        baseUrl: (e.GEMINI_AI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').trim().replace(/\/$/, ''),
      },
    },
    whatsapp: {
      enabled: bool(e.WHATSAPP_ENABLED, false),
      autoReplyEnabled: bool(cleanEnv(e.WHATSAPP_AUTO_REPLY_ENABLED), bool(e.WHATSAPP_ENABLED, false)),
      sandboxMode: bool(cleanEnv(e.WHATSAPP_TEST_MODE) || cleanEnv(e.WHATSAPP_SANDBOX_MODE), false),
      testRecipients: parseWaRecipientList(cleanEnv(e.WHATSAPP_TEST_RECIPIENTS)),
      sandboxPhoneNumberIds: [
        ...new Set<string>([
          ...parseWaRecipientList(cleanEnv(e.WHATSAPP_SANDBOX_PHONE_NUMBER_ID)),
          ...parseWaRecipientList(cleanEnv(e.WHATSAPP_SANDBOX_PHONE_NUMBER_IDS)),
        ]),
      ],
      verifyToken: (cleanEnv(e.WHATSAPP_VERIFY_TOKEN) ?? '').trim(),
      appSecret: (cleanEnv(e.WHATSAPP_APP_SECRET) ?? '').trim(),
      accessToken: (cleanEnv(e.WHATSAPP_ACCESS_TOKEN) ?? '').trim(),
      phoneNumberId: (cleanEnv(e.WHATSAPP_PHONE_NUMBER_ID) ?? '').trim(),
      businessAccountId: cleanEnv(e.WHATSAPP_BUSINESS_ACCOUNT_ID),
      apiVersion: (cleanEnv(e.WHATSAPP_API_VERSION) || 'v21.0').trim(),
      graphBaseUrl: (cleanEnv(e.WHATSAPP_GRAPH_BASE_URL) || 'https://graph.facebook.com').trim().replace(/\/$/, ''),
      processingMode: (() => {
        const m = (cleanEnv(e.WHATSAPP_PROCESSING_MODE) || 'auto').toLowerCase();
        return m === 'inline' || m === 'queue' ? m : 'auto';
      })(),
      geminiModel: (cleanEnv(e.WHATSAPP_GEMINI_MODEL) || cleanEnv(e.GEMINI_AI_MODEL) || 'gemini-flash-lite-latest')
        .trim()
        .replace(/^models\//, ''),
      geminiTimeoutMs: int(e.WHATSAPP_GEMINI_TIMEOUT_MS, 18_000),
      geminiMaxTokens: int(e.WHATSAPP_GEMINI_MAX_TOKENS, 1400),
      maxToolRounds: int(e.WHATSAPP_MAX_TOOL_ROUNDS, 5),
      maxProductCards: int(e.WHATSAPP_MAX_PRODUCT_CARDS, 4),
      rateLimitPerMinute: int(e.WHATSAPP_RATE_LIMIT_PER_MINUTE, 12),
      rateLimitPerDay: int(e.WHATSAPP_RATE_LIMIT_PER_DAY, 150),
    },
    sendzen: {
      enabled: bool(cleanEnv(e.SENDZEN_ENABLED), false),
      sandboxMode: bool(cleanEnv(e.SENDZEN_TEST_MODE), true),
      testRecipients: (() => {
        const parsed = parseStrictSendZenAllowlist(cleanEnv(e.SENDZEN_TEST_RECIPIENTS));
        return parsed.valid ? parsed.recipients : [];
      })(),
      apiKey: (cleanEnv(e.SENDZEN_API_KEY) ?? '').trim(),
      webhookSecret: (cleanEnv(e.SENDZEN_WEBHOOK_SECRET) ?? '').trim(),
      baseUrl: (cleanEnv(e.SENDZEN_BASE_URL) || 'https://api.sendzen.io').trim().replace(/\/$/, ''),
      fromNumber: cleanEnv(e.SENDZEN_FROM_NUMBER)?.replace(/\D/g, '') || undefined,
      processingMode: (() => {
        const m = (cleanEnv(e.SENDZEN_PROCESSING_MODE) || 'auto').toLowerCase();
        return m === 'inline' || m === 'queue' ? m : 'auto';
      })(),
      requestTimeoutMs: int(e.SENDZEN_TIMEOUT_MS, 12_000),
    },
    wholesale: {
      hidePublicPrices: bool(e.WHOLESALE_HIDE_PUBLIC_PRICES, true),
      autoQualify: bool(e.WHOLESALE_AUTO_QUALIFY, true),
    },
  };
};
