import { CallHandler, ExecutionContext, Injectable, NestInterceptor, Optional, StreamableFile } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { Observable, map } from 'rxjs';
import { RAW_RESPONSE_KEY } from '../decorators/auth.decorators';
import { normalizeMediaTree } from '../utils/media-url';
import { ApiResult } from '../utils/pagination';

export interface SuccessEnvelope<T> {
  success: true;
  statusCode: number;
  message: string;
  data: T;
  meta?: unknown;
}

/** Wraps every JSON response as { success, statusCode, message, data, meta? }. */
@Injectable()
export class TransformInterceptor implements NestInterceptor {
  constructor(
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly reflector?: Reflector,
  ) {}

  private normalize(context: ExecutionContext, payload: unknown): unknown {
    const req = context.switchToHttp().getRequest<Request | undefined>();
    if (req?.url?.includes('/audit-logs')) return payload;
    const publicUrl = this.config?.get<string>('publicUrl');
    const driver = this.config?.get<string>('storage.driver');
    const mediaBaseUrl = driver === 's3' ? this.config?.get<string>('storage.s3.publicUrl') : undefined;
    if (!publicUrl && !mediaBaseUrl) return payload;
    return normalizeMediaTree(payload, { publicUrl, mediaBaseUrl });
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const res = context.switchToHttp().getResponse<Response>();
    const raw =
      this.reflector?.getAllAndOverride<boolean>(RAW_RESPONSE_KEY, [context.getHandler(), context.getClass()]) ?? false;
    return next.handle().pipe(
      map((body: unknown) => {
        if (raw || body instanceof StreamableFile || Buffer.isBuffer(body) || res.headersSent) return body;
        if (body instanceof ApiResult) {
          const out: SuccessEnvelope<unknown> = {
            success: true,
            statusCode: res.statusCode,
            message: body.message ?? 'OK',
            data: this.normalize(context, body.data),
          };
          if (body.meta) out.meta = body.meta;
          return out;
        }
        return { success: true, statusCode: res.statusCode, message: 'OK', data: this.normalize(context, body ?? null) };
      }),
    );
  }
}
