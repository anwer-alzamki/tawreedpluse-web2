-- WhatsApp AI Commerce Integration (Additive Only)
-- Creates WhatsApp customer mapping, conversations, messages, webhook event deduplication,
-- AI tool execution logs, and an optional idempotencyKey column on orders.

CREATE TYPE "WhatsAppConversationStatus" AS ENUM ('ACTIVE', 'AWAITING_CONFIRMATION', 'COMPLETED', 'ESCALATED');
CREATE TYPE "WhatsAppMessageDirection" AS ENUM ('INBOUND', 'OUTBOUND');
CREATE TYPE "WhatsAppMessageType" AS ENUM ('TEXT', 'IMAGE', 'INTERACTIVE', 'SYSTEM');
CREATE TYPE "WhatsAppMessageStatus" AS ENUM ('RECEIVED', 'QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED');
CREATE TYPE "WhatsAppWebhookEventStatus" AS ENUM ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED');

ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "orders_idempotencyKey_key" ON "orders"("idempotencyKey");

CREATE TABLE IF NOT EXISTS "whatsapp_customers" (
    "id" TEXT NOT NULL,
    "waId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "profileName" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'ar',
    "customerId" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_customers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "whatsapp_conversations" (
    "id" TEXT NOT NULL,
    "waCustomerId" TEXT NOT NULL,
    "status" "WhatsAppConversationStatus" NOT NULL DEFAULT 'ACTIVE',
    "stage" TEXT NOT NULL DEFAULT 'BROWSING',
    "draftCheckout" JSONB,
    "lastOrderId" TEXT,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_conversations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "whatsapp_messages" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "externalMessageId" TEXT,
    "direction" "WhatsAppMessageDirection" NOT NULL,
    "type" "WhatsAppMessageType" NOT NULL DEFAULT 'TEXT',
    "status" "WhatsAppMessageStatus" NOT NULL DEFAULT 'RECEIVED',
    "textBody" TEXT,
    "mediaUrl" TEXT,
    "mediaId" TEXT,
    "payload" JSONB,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_messages_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "whatsapp_webhook_events" (
    "id" TEXT NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "externalMessageId" TEXT,
    "waId" TEXT,
    "payload" JSONB NOT NULL,
    "status" "WhatsAppWebhookEventStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_webhook_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ai_tool_logs" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT,
    "customerId" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'gemini',
    "model" TEXT NOT NULL,
    "toolName" TEXT NOT NULL,
    "args" JSONB,
    "resultSummary" JSONB,
    "success" BOOLEAN NOT NULL DEFAULT true,
    "errorMessage" TEXT,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_tool_logs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_customers_waId_key" ON "whatsapp_customers"("waId");
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_customers_customerId_key" ON "whatsapp_customers"("customerId");
CREATE INDEX IF NOT EXISTS "whatsapp_customers_phone_idx" ON "whatsapp_customers"("phone");

CREATE INDEX IF NOT EXISTS "whatsapp_conversations_waCustomerId_status_idx" ON "whatsapp_conversations"("waCustomerId", "status");
CREATE INDEX IF NOT EXISTS "whatsapp_conversations_lastMessageAt_idx" ON "whatsapp_conversations"("lastMessageAt");

CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_messages_externalMessageId_key" ON "whatsapp_messages"("externalMessageId");
CREATE INDEX IF NOT EXISTS "whatsapp_messages_conversationId_createdAt_idx" ON "whatsapp_messages"("conversationId", "createdAt");
CREATE INDEX IF NOT EXISTS "whatsapp_messages_status_idx" ON "whatsapp_messages"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_webhook_events_dedupKey_key" ON "whatsapp_webhook_events"("dedupKey");
CREATE INDEX IF NOT EXISTS "whatsapp_webhook_events_status_createdAt_idx" ON "whatsapp_webhook_events"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "whatsapp_webhook_events_externalMessageId_idx" ON "whatsapp_webhook_events"("externalMessageId");

CREATE INDEX IF NOT EXISTS "ai_tool_logs_conversationId_createdAt_idx" ON "ai_tool_logs"("conversationId", "createdAt");
CREATE INDEX IF NOT EXISTS "ai_tool_logs_customerId_createdAt_idx" ON "ai_tool_logs"("customerId", "createdAt");
CREATE INDEX IF NOT EXISTS "ai_tool_logs_toolName_createdAt_idx" ON "ai_tool_logs"("toolName", "createdAt");

ALTER TABLE "whatsapp_customers" ADD CONSTRAINT "whatsapp_customers_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_waCustomerId_fkey" FOREIGN KEY ("waCustomerId") REFERENCES "whatsapp_customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "whatsapp_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_tool_logs" ADD CONSTRAINT "ai_tool_logs_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "whatsapp_conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
