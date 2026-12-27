#!/usr/bin/env node
/**
 * Tawreed Plus — Free WhatsApp Cloud API Sandbox Helper (TEST MODE ONLY)
 *
 * Usage:
 *   node scripts/whatsapp-sandbox.cjs verify-env
 *   node scripts/whatsapp-sandbox.cjs send-hello [toWaId]
 *   node scripts/whatsapp-sandbox.cjs send-text "<message>" [toWaId]
 *   node scripts/whatsapp-sandbox.cjs simulate-webhook [baseUrl]
 *
 * Reads `backend/.env.sandbox` (or `ENV_FILE`) without modifying production files
 * and never prints access tokens, app secrets, or API keys.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
  return true;
}

function normalizeWaId(raw) {
  return String(raw || '').replace(/\D/g, '');
}

function parseRecipients(raw) {
  if (!raw) return [];
  const out = new Set();
  for (const part of String(raw).split(/[,;]+/)) {
    const d = normalizeWaId(part);
    if (d) out.add(d);
  }
  return [...out];
}

function isTruthy(v) {
  return ['1', 'true', 'yes', 'on'].includes(String(v || '').trim().toLowerCase());
}

function assertSandboxConfig() {
  const nodeEnv = String(process.env.NODE_ENV || 'development').trim().toLowerCase();
  const vercelEnv = String(process.env.VERCEL_ENV || '').trim().toLowerCase();
  if (nodeEnv === 'production' || vercelEnv === 'production') {
    throw new Error('Production guard triggered: sandbox scripts cannot run when NODE_ENV=production or VERCEL_ENV=production');
  }
  if (!isTruthy(process.env.WHATSAPP_ENABLED)) {
    throw new Error('WHATSAPP_ENABLED must be true in .env.sandbox');
  }
  if (!isTruthy(process.env.WHATSAPP_TEST_MODE || process.env.WHATSAPP_SANDBOX_MODE)) {
    throw new Error('WHATSAPP_TEST_MODE must be true (TEST MODE)');
  }
  const recipients = parseRecipients(process.env.WHATSAPP_TEST_RECIPIENTS);
  if (!recipients.length) {
    throw new Error('WHATSAPP_TEST_RECIPIENTS must list at least one Meta-verified test phone number');
  }
  const phoneNumberId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const accessToken = String(process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const apiVersion = String(process.env.WHATSAPP_API_VERSION || '').trim();
  if (!/^\d{5,32}$/.test(phoneNumberId)) {
    throw new Error('WHATSAPP_PHONE_NUMBER_ID must be numeric');
  }
  if (!accessToken || accessToken.startsWith('replace-with-')) {
    throw new Error('WHATSAPP_ACCESS_TOKEN is missing or still set to a placeholder');
  }
  if (!/^v\d+\.\d+$/.test(apiVersion)) {
    throw new Error('WHATSAPP_API_VERSION must be explicitly set (e.g. v25.0)');
  }
  return {
    mode: 'TEST_MODE',
    nodeEnv,
    apiVersion,
    phoneNumberId,
    recipients,
    accessToken,
    verifyToken: String(process.env.WHATSAPP_VERIFY_TOKEN || '').trim(),
    appSecret: String(process.env.WHATSAPP_APP_SECRET || '').trim(),
    publicUrl: String(process.env.PUBLIC_URL || '').trim(),
  };
}

function assertVerifiedRecipient(cfg, rawTo) {
  const target = normalizeWaId(rawTo || cfg.recipients[0]);
  if (!cfg.recipients.includes(target)) {
    throw new Error('TEST MODE guard: target recipient is not in WHATSAPP_TEST_RECIPIENTS');
  }
  return target;
}

async function callMetaMessages(cfg, payload) {
  const url = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.accessToken}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = body?.error?.code ?? res.status;
    const msg = body?.error?.message ?? `HTTP ${res.status}`;
    throw new Error(`Meta Graph API error (code=${code}): ${msg}`);
  }
  return body;
}

async function simulateWebhook(cfg, baseUrl) {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const challenge = `sandbox-${Date.now()}`;
  if (!cfg.verifyToken || cfg.verifyToken.startsWith('replace-with-')) {
    throw new Error('WHATSAPP_VERIFY_TOKEN is required for webhook simulation');
  }
  if (!cfg.appSecret || cfg.appSecret.startsWith('replace-with-')) {
    throw new Error('WHATSAPP_APP_SECRET is required for webhook signature simulation');
  }

  // 1. GET webhook verification
  const verifyRes = await fetch(
    `${cleanBase}/api/v1/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(cfg.verifyToken)}&hub.challenge=${encodeURIComponent(challenge)}`,
  );
  const verifyBody = await verifyRes.text();
  if (verifyRes.status !== 200 || verifyBody !== challenge) {
    throw new Error(`Webhook GET verification failed: status=${verifyRes.status}`);
  }

  // 2. Invalid signature test
  const samplePayload = {
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: cfg.phoneNumberId },
              contacts: [{ wa_id: cfg.recipients[0], profile: { name: 'Sandbox Tester' } }],
              messages: [
                {
                  id: `wamid.sandbox.${Date.now()}`,
                  from: cfg.recipients[0],
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'text',
                  text: { body: 'مرحبا' },
                },
              ],
            },
          },
        ],
      },
    ],
  };
  const raw = JSON.stringify(samplePayload);
  const badRes = await fetch(`${cleanBase}/api/v1/whatsapp/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` },
    body: raw,
  });
  if (badRes.status !== 401) {
    throw new Error(`Invalid signature check expected 401, got ${badRes.status}`);
  }

  // 3. Valid signature + duplicate check
  const sig = `sha256=${crypto.createHmac('sha256', cfg.appSecret).update(raw).digest('hex')}`;
  const goodRes = await fetch(`${cleanBase}/api/v1/whatsapp/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig },
    body: raw,
  });
  const goodJson = await goodRes.json().catch(() => ({}));
  if (goodRes.status !== 200) {
    throw new Error(`Signed webhook POST failed: status=${goodRes.status}`);
  }

  const dupRes = await fetch(`${cleanBase}/api/v1/whatsapp/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig },
    body: raw,
  });
  const dupJson = await dupRes.json().catch(() => ({}));

  return {
    getVerification: 'PASS',
    invalidSignatureRejected: 'PASS (401)',
    inboundWebhook: goodJson?.data ?? goodJson,
    duplicateProtection: dupJson?.data ?? dupJson,
  };
}

async function main() {
  const backendDir = path.resolve(__dirname, '..');
  const envFile = process.env.ENV_FILE
    ? path.resolve(backendDir, process.env.ENV_FILE)
    : path.join(backendDir, '.env.sandbox');
  loadEnvFile(envFile);

  const cmd = process.argv[2] || 'verify-env';
  const cfg = assertSandboxConfig();

  if (cmd === 'verify-env') {
    console.log(
      JSON.stringify(
        {
          status: 'OK',
          mode: cfg.mode,
          nodeEnv: cfg.nodeEnv,
          apiVersion: cfg.apiVersion,
          phoneNumberId: cfg.phoneNumberId,
          verifiedRecipientCount: cfg.recipients.length,
          hasAccessToken: true,
          hasAppSecret: Boolean(cfg.appSecret && !cfg.appSecret.startsWith('replace-with-')),
          hasVerifyToken: Boolean(cfg.verifyToken && !cfg.verifyToken.startsWith('replace-with-')),
          publicUrlConfigured: Boolean(
            cfg.publicUrl &&
              cfg.publicUrl.startsWith('https://') &&
              !cfg.publicUrl.includes('replace-with-') &&
              !cfg.publicUrl.includes('.example.com'),
          ),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (cmd === 'send-hello') {
    const to = assertVerifiedRecipient(cfg, process.argv[3]);
    const res = await callMetaMessages(cfg, {
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: { name: 'hello_world', language: { code: 'en_US' } },
    });
    console.log(JSON.stringify({ mode: 'TEST_MODE', action: 'send-hello', status: 'SENT', messageId: res?.messages?.[0]?.id ?? null }, null, 2));
    return;
  }

  if (cmd === 'send-text') {
    const body = process.argv[3];
    if (!body) throw new Error('Usage: send-text "<message>" [toWaId]');
    const to = assertVerifiedRecipient(cfg, process.argv[4]);
    const res = await callMetaMessages(cfg, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: { preview_url: false, body: `[TEST MODE]\n${body}` },
    });
    console.log(JSON.stringify({ mode: 'TEST_MODE', action: 'send-text', status: 'SENT', messageId: res?.messages?.[0]?.id ?? null }, null, 2));
    return;
  }

  if (cmd === 'simulate-webhook') {
    const baseUrl = process.argv[3] || `http://127.0.0.1:${process.env.PORT || 4000}`;
    const result = await simulateWebhook(cfg, baseUrl);
    console.log(JSON.stringify({ mode: 'TEST_MODE', ...result }, null, 2));
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((err) => {
  console.error(`[TEST MODE ERROR] ${err.message}`);
  process.exit(1);
});
