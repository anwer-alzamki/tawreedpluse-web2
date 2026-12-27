import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';
import { PrismaService } from '../../database/prisma.service';
import { AUDIT_ACTION_KEY, AUDIT_ENTITY_KEY, AUDIENCE_KEY, SKIP_AUDIT_KEY } from '../decorators';
import type { Principal } from '../types/principal';
import { ApiResult } from '../utils/pagination';
import { redact } from '../utils/sanitize';

const METHOD_ACTION: Record<string, string> = { POST: 'CREATE', PUT: 'UPDATE', PATCH: 'UPDATE', DELETE: 'DELETE' };

/** Records every successful admin mutation in audit_logs (fire-and-forget). */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request & { user?: Principal }>();
    const targets = [context.getHandler(), context.getClass()];
    const audience = this.reflector.getAllAndOverride<string>(AUDIENCE_KEY, targets);
    const action =
      this.reflector.getAllAndOverride<string>(AUDIT_ACTION_KEY, targets) ?? METHOD_ACTION[req.method];
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_AUDIT_KEY, targets);

    if (audience !== 'admin' || !action || skip) return next.handle();

    const entityType =
      this.reflector.getAllAndOverride<string>(AUDIT_ENTITY_KEY, targets) ??
      context.getClass().name.replace(/Admin|Controller/g, '');

    return next.handle().pipe(
      tap((result: unknown) => {
        const user = req.user?.type === 'admin' ? req.user : undefined;
        const data = result instanceof ApiResult ? result.data : result;
        const entityId =
          (req.params?.id as string | undefined) ??
          (data && typeof data === 'object' && 'id' in data ? String((data as { id: unknown }).id) : undefined);
        this.prisma.auditLog
          .create({
            data: {
              userId: user?.id,
              userEmail: user?.email,
              action,
              entityType,
              entityId,
              method: req.method,
              path: req.originalUrl.slice(0, 500),
              newValues: (redact(req.body) as object) ?? undefined,
              ipAddress: req.ip,
              userAgent: req.headers['user-agent']?.slice(0, 300),
            },
          })
          .catch((e: Error) => this.logger.warn(`Audit write failed: ${e.message}`));
      }),
    );
  }
}
