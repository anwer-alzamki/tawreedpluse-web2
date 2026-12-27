import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';
import type { AppConfig } from '../../config/configuration';
import { QueueService } from '../queue/queue.service';

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

const MAIL_JOB = 'mail.send';

/** Sends e-mail through SMTP via the background queue. Without SMTP_HOST, messages are logged (development). */
@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private readonly cfg: AppConfig['mail'];
  private transporter?: Transporter;

  constructor(
    config: ConfigService,
    private readonly queue: QueueService,
  ) {
    this.cfg = config.get<AppConfig['mail']>('mail')!;
    if (this.cfg.host) {
      this.transporter = nodemailer.createTransport({
        host: this.cfg.host,
        port: this.cfg.port,
        secure: this.cfg.secure,
        auth: this.cfg.user ? { user: this.cfg.user, pass: this.cfg.pass } : undefined,
      });
    }
  }

  onModuleInit() {
    this.queue.register<MailMessage>(MAIL_JOB, (m) => this.deliver(m));
  }

  get resetUrl(): string {
    return this.cfg.resetUrl;
  }

  async send(message: MailMessage): Promise<void> {
    await this.queue.add(MAIL_JOB, message);
  }

  private async deliver(m: MailMessage): Promise<void> {
    if (!this.transporter) {
      this.logger.log(`[mail:dev] to=${m.to} subject="${m.subject}"\n${m.text ?? m.html}`);
      return;
    }
    await this.transporter.sendMail({ from: this.cfg.from, to: m.to, subject: m.subject, html: m.html, text: m.text });
  }
}
