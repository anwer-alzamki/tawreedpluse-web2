import { DeleteObjectCommand, ListBucketsCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { HttpException, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { dirname, join, resolve } from 'path';
import type { AppConfig } from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { resolveS3PublicUrl } from '../utils/media-url';

export interface StoredFile {
  url: string;
  key: string;
}

export interface StoredBinaryFile {
  id: string;
  key: string;
  mimeType: string;
  size: number;
  data: Buffer;
}

/**
 * Stores uploaded files in S3-compatible object storage (preferred in production),
 * PostgreSQL (`stored_uploads`, automatic persistent fallback on read-only serverless runtimes like Vercel),
 * or local disk (development, served at /uploads).
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly cfg: AppConfig['storage'];
  private readonly publicUrl: string;
  private readonly s3?: S3Client;
  private bucketPromise?: Promise<string>;

  constructor(
    config: ConfigService,
    @Optional() private readonly prisma?: PrismaService,
  ) {
    this.cfg = config.get<AppConfig['storage']>('storage')!;
    this.publicUrl = config.get<string>('publicUrl')!;
    if (this.cfg.driver === 's3') {
      const { region, endpoint, accessKeyId, secretAccessKey, forcePathStyle, bucket } = this.cfg.s3;
      if (!accessKeyId || !secretAccessKey || (!bucket && !endpoint)) {
        throw new Error('STORAGE_DRIVER=s3 requires S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and S3_BUCKET (or S3_ENDPOINT)');
      }
      this.s3 = new S3Client({
        region,
        endpoint,
        forcePathStyle,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        credentials: { accessKeyId, secretAccessKey },
      });
    } else if (this.cfg.driver === 'database') {
      this.logger.log('StorageService using PostgreSQL persistent upload store (configure S3 env vars to use object storage).');
    } else if (process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME) {
      this.logger.warn(
        'StorageService is using local driver in a serverless environment; configure S3/Neon Object Storage env vars (STORAGE_DRIVER=s3, S3_BUCKET, AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION) so uploads persist.',
      );
    }
  }

  get driver(): 'local' | 's3' | 'database' {
    return this.cfg.driver;
  }

  get maxBytes(): number {
    return this.cfg.maxFileSizeMb * 1024 * 1024;
  }

  get localRoot(): string {
    return resolve(this.cfg.localDir);
  }

  async save(buffer: Buffer, opts: { folder: string; ext: string; mime: string }): Promise<StoredFile> {
    const folder = opts.folder.replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'misc';
    const key = `${folder}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.${opts.ext}`;
    if (this.s3) return this.saveToS3(key, buffer, opts.mime);
    if (this.cfg.driver === 'database') return this.saveToDatabase(key, buffer, opts.mime);
    return this.saveLocally(key, buffer, opts.mime);
  }

  async readFromDatabase(key: string): Promise<StoredBinaryFile | null> {
    if (!this.prisma) return null;
    const row = await this.prisma.storedUpload.findUnique({ where: { key } });
    if (!row) return null;
    return {
      id: row.id,
      key: row.key,
      mimeType: row.mimeType,
      size: row.size,
      data: Buffer.from(row.data),
    };
  }

  async remove(key: string | null | undefined): Promise<void> {
    if (!key) return;
    try {
      if (this.s3) {
        const bucket = await this.resolveBucket();
        await this.s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      } else if (this.cfg.driver === 'database') {
        await this.prisma?.storedUpload.deleteMany({ where: { key } });
      } else {
        const path = resolve(this.localRoot, key);
        if (path.startsWith(this.localRoot)) await unlink(path);
      }
    } catch (e) {
      this.logger.warn(`Could not delete ${key}: ${(e as Error).message}`);
    }
  }

  private async saveToDatabase(key: string, buffer: Buffer, mime: string): Promise<StoredFile> {
    if (!this.prisma) {
      throw new ServiceUnavailableException(
        'Database upload storage is unavailable; configure S3/Neon Object Storage (STORAGE_DRIVER=s3, S3_BUCKET, AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION).',
      );
    }
    try {
      await this.prisma.storedUpload.create({
        data: {
          key,
          mimeType: mime,
          size: buffer.length,
          data: buffer,
        },
      });
      return { key, url: `${this.publicUrl}/uploads/${key}` };
    } catch (err) {
      this.logger.error(`Database upload failed for "${key}": ${(err as Error).message}`);
      throw new ServiceUnavailableException(
        'Failed to store uploaded file in database. Ensure pending migrations are applied or configure S3/Neon Object Storage.',
      );
    }
  }

  private async saveToS3(key: string, buffer: Buffer, mime: string): Promise<StoredFile> {
    try {
      const bucket = await this.resolveBucket();
      await this.s3!.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: buffer,
          ContentType: mime,
          CacheControl: 'public, max-age=31536000, immutable',
        }),
      );
      const base = resolveS3PublicUrl({ ...this.cfg.s3, bucket }) ?? `https://${bucket}.s3.amazonaws.com`;
      return { key, url: `${base}/${key}` };
    } catch (err) {
      if (err instanceof HttpException) throw err;
      const e = err as { name?: string; Code?: string; code?: string; message?: string; $metadata?: { httpStatusCode?: number } };
      this.logger.error(
        `S3 upload failed (key=${key}, bucket=${this.cfg.s3.bucket ?? 'auto'}, name=${e?.name}, code=${e?.Code ?? e?.code}, status=${e?.$metadata?.httpStatusCode}): ${e?.message ?? String(err)}`,
      );
      throw new ServiceUnavailableException('Failed to upload file to object storage. Check S3 credentials, bucket, and permissions.');
    }
  }

  private async saveLocally(key: string, buffer: Buffer, mime: string): Promise<StoredFile> {
    const path = join(this.localRoot, key);
    try {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, buffer);
      return { key, url: `${this.publicUrl}/uploads/${key}` };
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      const isServerless = Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME);
      const isReadOnlyFs =
        e?.code === 'EROFS' ||
        e?.code === 'EACCES' ||
        e?.code === 'EPERM' ||
        (e?.code === 'ENOENT' && (isServerless || this.localRoot.startsWith('/var/task')));
      this.logger.error(`Local upload failed at "${path}" (${e?.code ?? e?.name}): ${e?.message ?? String(err)}`);
      if (isReadOnlyFs && this.prisma) {
        this.logger.warn(`Falling back to PostgreSQL upload store for "${key}" because local storage is read-only.`);
        return this.saveToDatabase(key, buffer, mime);
      }
      if (isReadOnlyFs) {
        throw new ServiceUnavailableException(
          'Local upload directory is not writable in this serverless environment; configure S3/Neon Object Storage (STORAGE_DRIVER=s3, S3_BUCKET, AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION) and redeploy.',
        );
      }
      throw new ServiceUnavailableException('Failed to save uploaded file to local storage.');
    }
  }

  private async resolveBucket(): Promise<string> {
    if (this.cfg.s3.bucket) return this.cfg.s3.bucket;
    if (!this.s3) throw new ServiceUnavailableException('Object storage client is not initialized.');
    if (!this.bucketPromise) {
      this.bucketPromise = this.s3
        .send(new ListBucketsCommand({}))
        .then((res) => {
          const names = (res.Buckets ?? []).map((b) => b.Name).filter((n): n is string => Boolean(n));
          if (names.length === 1) return names[0];
          const reason =
            names.length === 0
              ? 'No S3 buckets found for the configured endpoint; create a bucket and set S3_BUCKET.'
              : `Multiple S3 buckets found (${names.join(', ')}); set S3_BUCKET explicitly.`;
          this.logger.error(reason);
          throw new ServiceUnavailableException(reason);
        })
        .catch((err: unknown) => {
          this.bucketPromise = undefined;
          throw err;
        });
    }
    return this.bucketPromise;
  }
}
