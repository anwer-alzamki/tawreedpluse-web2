import { Injectable, Logger, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationType, Prisma } from '@prisma/client';
import { Subject } from 'rxjs';
import { PushService } from '../../common/push/push.service';
import { QueueService } from '../../common/queue/queue.service';
import { normalizeMediaUrl } from '../../common/utils/media-url';
import { ApiResult, pageArgs, paginated } from '../../common/utils/pagination';
import { PrismaService } from '../../database/prisma.service';
import type { BroadcastPushDto, NotificationQueryDto } from './dto/notification.dto';

export interface NotificationContent {
  type: NotificationType | keyof typeof NotificationType;
  titleEn: string;
  titleAr: string;
  bodyEn: string;
  bodyAr: string;
  data?: Record<string, string | number | boolean | null>;
}

type Tx = Prisma.TransactionClient;
const PUSH_ONE = 'push.notification';
const PUSH_BROADCAST = 'push.broadcast';

@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly adminEvents$ = new Subject<{ data: { id: string; type: string; titleEn: string; titleAr: string; data: unknown } }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly push: PushService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  onModuleInit() {
    this.queue.register<{ notificationId: string }>(PUSH_ONE, (d) => this.deliverPush(d.notificationId));
    this.queue.register<BroadcastPushDto>(PUSH_BROADCAST, (d) => this.deliverBroadcast(d));
  }

  adminStream() {
    return this.adminEvents$.asObservable();
  }

  /** Staff inbox notification. Safe to call inside a transaction (pass `tx`). */
  async notifyAdmins(content: NotificationContent, tx: Tx = this.prisma) {
    const created = await tx.notification.create({
      data: { audience: 'ADMIN', ...content, type: content.type as NotificationType, data: content.data ?? undefined },
    });
    this.adminEvents$.next({
      data: {
        id: created.id,
        type: String(created.type),
        titleEn: created.titleEn,
        titleAr: created.titleAr,
        data: created.data ?? null,
      },
    });
    return created;
  }

  /** Customer notification + FCM push. Call after the surrounding transaction has committed. */
  async notifyCustomer(customerId: string, content: NotificationContent, opts: { push?: boolean } = { push: true }) {
    const n = await this.prisma.notification.create({
      data: { audience: 'CUSTOMER', customerId, ...content, type: content.type as NotificationType, data: content.data ?? undefined },
    });
    if (opts.push !== false) await this.queue.add(PUSH_ONE, { notificationId: n.id });
    return n;
  }

  async broadcast(dto: BroadcastPushDto) {
    await this.queue.add(PUSH_BROADCAST, dto);
    return { queued: true };
  }

  // ---------------------------------------------------------------- admin inbox
  async listAdmin(q: NotificationQueryDto) {
    const where: Prisma.NotificationWhereInput = {
      audience: 'ADMIN',
      ...(q.type ? { type: q.type } : {}),
      ...(q.unread === true ? { readAt: null } : q.unread === false ? { readAt: { not: null } } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q.page, q.limit) }),
      this.prisma.notification.count({ where }),
    ]);
    return paginated(items, total, q.page, q.limit);
  }

  async unreadCountAdmin() {
    return { count: await this.prisma.notification.count({ where: { audience: 'ADMIN', readAt: null } }) };
  }

  async markReadAdmin(id: string) {
    const res = await this.prisma.notification.updateMany({ where: { id, audience: 'ADMIN' }, data: { readAt: new Date() } });
    if (!res.count) throw new NotFoundException('Notification not found');
    return { id, read: true };
  }

  async markAllReadAdmin() {
    const res = await this.prisma.notification.updateMany({ where: { audience: 'ADMIN', readAt: null }, data: { readAt: new Date() } });
    return { updated: res.count };
  }

  // ---------------------------------------------------------------- customer
  async listCustomer(customerId: string, q: NotificationQueryDto) {
    const where: Prisma.NotificationWhereInput = {
      audience: 'CUSTOMER',
      customerId,
      ...(q.unread === true ? { readAt: null } : {}),
    };
    const [items, total, unread] = await this.prisma.$transaction([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q.page, q.limit) }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { audience: 'CUSTOMER', customerId, readAt: null } }),
    ]);
    const res = paginated(items, total, q.page, q.limit);
    return new ApiResult(res.data, { ...res.meta, unread });
  }

  async markReadCustomer(customerId: string, id: string) {
    const res = await this.prisma.notification.updateMany({ where: { id, customerId }, data: { readAt: new Date() } });
    if (!res.count) throw new NotFoundException('Notification not found');
    return { id, read: true };
  }

  async registerDevice(customerId: string, token: string, platform: 'ANDROID' | 'IOS' | 'WEB', locale?: string) {
    return this.prisma.deviceToken.upsert({
      where: { token },
      create: { customerId, token, platform, locale },
      update: { customerId, platform, locale, lastSeenAt: new Date() },
      select: { id: true, platform: true, locale: true, lastSeenAt: true },
    });
  }

  async unregisterDevice(customerId: string, token: string) {
    await this.prisma.deviceToken.deleteMany({ where: { token, customerId } });
    return { removed: true };
  }

  // ---------------------------------------------------------------- push workers
  private async deliverPush(notificationId: string) {
    const n = await this.prisma.notification.findUnique({
      where: { id: notificationId },
      include: { customer: { select: { deviceTokens: { select: { token: true, locale: true } } } } },
    });
    if (!n?.customer || n.pushedAt) return;
    const data = this.stringData(n.data, { notificationId: n.id, type: n.type });
    const ar = n.customer.deviceTokens.filter((t) => t.locale !== 'en').map((t) => t.token);
    const en = n.customer.deviceTokens.filter((t) => t.locale === 'en').map((t) => t.token);
    const invalid = [
      ...(await this.push.sendToTokens(ar, { title: n.titleAr, body: n.bodyAr, data })),
      ...(await this.push.sendToTokens(en, { title: n.titleEn, body: n.bodyEn, data })),
    ];
    await this.prisma.notification.update({ where: { id: n.id }, data: { pushedAt: new Date() } });
    if (invalid.length) await this.prisma.deviceToken.deleteMany({ where: { token: { in: invalid } } });
  }

  private async deliverBroadcast(dto: BroadcastPushDto) {
    const where: Prisma.CustomerWhereInput = {
      status: 'ACTIVE',
      deletedAt: null,
      ...(dto.customerIds?.length ? { id: { in: dto.customerIds } } : {}),
    };
    const batchSize = 500;
    let cursor: string | undefined;
    let sent = 0;
    for (;;) {
      const customers = await this.prisma.customer.findMany({
        where,
        select: { id: true, deviceTokens: { select: { token: true, locale: true } } },
        orderBy: { id: 'asc' },
        take: batchSize,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (!customers.length) break;
      cursor = customers[customers.length - 1].id;
      await this.prisma.notification.createMany({
        data: customers.map((c) => ({
          audience: 'CUSTOMER' as const,
          customerId: c.id,
          type: 'PROMOTION' as const,
          titleEn: dto.titleEn,
          titleAr: dto.titleAr,
          bodyEn: dto.bodyEn,
          bodyAr: dto.bodyAr,
          data: dto.data ?? undefined,
          pushedAt: new Date(),
        })),
      });
      const tokens = customers.flatMap((c) => c.deviceTokens);
      const data = this.stringData(dto.data ?? null, { type: 'PROMOTION' });
      const resolvedImageUrl = normalizeMediaUrl(dto.imageUrl, {
        publicUrl: this.config?.get<string>('publicUrl'),
        mediaBaseUrl: this.config?.get<string>('storage.driver') === 's3' ? this.config?.get<string>('storage.s3.publicUrl') : undefined,
      });
      const imageUrl = resolvedImageUrl?.startsWith('http') ? resolvedImageUrl : undefined;
      const invalid = [
        ...(await this.push.sendToTokens(tokens.filter((t) => t.locale !== 'en').map((t) => t.token), { title: dto.titleAr, body: dto.bodyAr, data, imageUrl })),
        ...(await this.push.sendToTokens(tokens.filter((t) => t.locale === 'en').map((t) => t.token), { title: dto.titleEn, body: dto.bodyEn, data, imageUrl })),
      ];
      if (invalid.length) await this.prisma.deviceToken.deleteMany({ where: { token: { in: invalid } } });
      sent += customers.length;
      if (customers.length < batchSize) break;
    }
    this.logger.log(`Broadcast "${dto.titleEn}" delivered to ${sent} customers`);
  }

  private stringData(data: Prisma.JsonValue | null, extra: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = { ...extra };
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      for (const [k, v] of Object.entries(data)) if (v !== null && v !== undefined) out[k] = String(v);
    }
    return out;
  }
}
