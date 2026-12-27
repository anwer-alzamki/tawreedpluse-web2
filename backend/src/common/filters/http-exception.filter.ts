import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';

interface ErrorBody {
  success: false;
  statusCode: number;
  message: string;
  errors?: unknown;
  path: string;
  timestamp: string;
}

/** Centralised error handler: every error leaves the API in the same envelope. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');
  private readonly isProd = process.env.NODE_ENV === 'production';

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let errors: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const b = body as Record<string, unknown>;
        if (Array.isArray(b.message)) {
          message = 'Validation failed';
          errors = b.message;
        } else if (typeof b.message === 'string') {
          message = b.message;
        }
        if (b.errors) errors = b.errors;
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      ({ status, message } = this.mapPrisma(exception));
    } else if (exception instanceof Prisma.PrismaClientValidationError) {
      status = HttpStatus.BAD_REQUEST;
      message = 'Invalid query parameters';
    } else if (exception instanceof Error) {
      if ((exception as { type?: string }).type === 'entity.parse.failed') {
        status = HttpStatus.BAD_REQUEST;
        message = 'Malformed JSON body';
      } else {
        message = this.isProd ? 'Internal server error' : exception.message;
      }
    }

    if (status >= 500) {
      this.logger.error(
        `${req.method} ${req.originalUrl} → ${status}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const payload: ErrorBody = {
      success: false,
      statusCode: status,
      message,
      ...(errors !== undefined ? { errors } : {}),
      path: req.originalUrl,
      timestamp: new Date().toISOString(),
    };
    res.status(status).json(payload);
  }

  private mapPrisma(e: Prisma.PrismaClientKnownRequestError): { status: number; message: string } {
    switch (e.code) {
      case 'P2002': {
        const target = (e.meta?.target as string[] | string | undefined) ?? 'field';
        return {
          status: HttpStatus.CONFLICT,
          message: `A record with this ${Array.isArray(target) ? target.join(', ') : target} already exists`,
        };
      }
      case 'P2025':
        return { status: HttpStatus.NOT_FOUND, message: 'Record not found' };
      case 'P2003':
        return { status: HttpStatus.CONFLICT, message: 'Operation violates a relation constraint (record is in use or reference is invalid)' };
      case 'P2034':
        return { status: HttpStatus.CONFLICT, message: 'Concurrent update conflict, please retry' };
      default:
        return { status: HttpStatus.BAD_REQUEST, message: this.isProd ? 'Database request failed' : e.message };
    }
  }
}
