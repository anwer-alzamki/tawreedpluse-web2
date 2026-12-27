import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync } from 'fs';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';

export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, string>;
  imageUrl?: string;
}

/**
 * Firebase Cloud Messaging sender for the Flutter app.
 * FIREBASE_SERVICE_ACCOUNT may be the service-account JSON itself or a path to it.
 * Without it, pushes are logged (development).
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private readonly app?: App;

  constructor(config: ConfigService) {
    const raw = config.get<string>('firebase.serviceAccount');
    if (!raw) return;
    try {
      const json = raw.trim().startsWith('{') ? raw : readFileSync(raw, 'utf8');
      this.app = getApps()[0] ?? initializeApp({ credential: cert(JSON.parse(json)) });
    } catch (e) {
      this.logger.error(`Firebase init failed: ${(e as Error).message}`);
    }
  }

  get enabled(): boolean {
    return !!this.app;
  }

  /** Sends to device tokens; returns tokens FCM reports as permanently invalid (caller should delete them). */
  async sendToTokens(tokens: string[], message: PushMessage): Promise<string[]> {
    if (!tokens.length) return [];
    if (!this.app) {
      this.logger.log(`[push:dev] ${tokens.length} device(s): ${message.title} — ${message.body}`);
      return [];
    }
    const invalid: string[] = [];
    for (let i = 0; i < tokens.length; i += 500) {
      const batch = tokens.slice(i, i + 500);
      const res = await getMessaging(this.app).sendEachForMulticast({
        tokens: batch,
        notification: { title: message.title, body: message.body, imageUrl: message.imageUrl },
        data: message.data,
        android: { priority: 'high' },
        apns: { payload: { aps: { sound: 'default' } } },
      });
      res.responses.forEach((r, idx) => {
        const code = r.error?.code;
        if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
          invalid.push(batch[idx]);
        }
      });
    }
    return invalid;
  }
}
