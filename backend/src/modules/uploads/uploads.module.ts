import {
  BadRequestException,
  Controller,
  Get,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiPropertyOptional } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { IsIn, IsOptional } from 'class-validator';
import type { Request, Response } from 'express';
import { AdminApi, Public, SkipAudit } from '../../common/decorators';
import { StorageService } from '../../common/storage/storage.service';
import { validateUpload } from '../../common/storage/file-validation';

const FOLDERS = ['products', 'categories', 'brands', 'banners', 'receipts', 'avatars', 'customers', 'store', 'notifications', 'campaigns', 'beauty-studio', 'payment-methods', 'misc'] as const;
const FOLDER_SET = new Set<string>(FOLDERS);
const PERIOD_RE = /^\d{4}-\d{2}$/;
const FILENAME_RE = /^[a-z0-9-]+\.(jpg|jpeg|png|webp|gif|pdf)$/i;

class UploadQueryDto {
  @ApiPropertyOptional({ enum: FOLDERS, default: 'misc' })
  @IsOptional()
  @IsIn(FOLDERS)
  folder?: (typeof FOLDERS)[number];
}

@AdminApi('Uploads')
@SkipAudit()
@Controller('admin/uploads')
class UploadsController {
  constructor(private readonly storage: StorageService) {}

  /** Generic upload for images (and PDFs for receipts). Returns a public URL. Any authenticated staff member may upload. */
  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  async upload(@UploadedFile() file: Express.Multer.File | undefined, @Query() q: UploadQueryDto) {
    if (!file) throw new BadRequestException('Attach a file in field "file"');
    const folder = q.folder ?? 'misc';
    const kinds = folder === 'receipts' ? (['image', 'document'] as const) : (['image'] as const);
    const { mime, ext } = validateUpload(file, [...kinds], this.storage.maxBytes);
    const stored = await this.storage.save(file.buffer, { folder, ext, mime });
    return { ...stored, mime, size: file.size };
  }
}

/** Public endpoint serving database-backed uploads (serverless fallback when S3 is not configured). */
@Public()
@SkipAudit()
@SkipThrottle()
@Controller('uploads')
class PublicUploadsController {
  constructor(private readonly storage: StorageService) {}

  @Get(':folder/:period/:filename')
  async serve(
    @Param('folder') folder: string,
    @Param('period') period: string,
    @Param('filename') filename: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!FOLDER_SET.has(folder) || !PERIOD_RE.test(period) || !FILENAME_RE.test(filename)) {
      throw new NotFoundException('File not found');
    }
    const key = `${folder}/${period}/${filename}`;
    const stored = await this.storage.readFromDatabase(key);
    if (!stored) throw new NotFoundException('File not found');

    const etag = `"${stored.id}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

    if (req.headers['if-none-match'] === etag) {
      res.status(304);
      return;
    }

    res.setHeader('Content-Type', stored.mimeType);
    res.setHeader('Content-Length', String(stored.size));
    res.setHeader('Content-Disposition', 'inline');
    return new StreamableFile(stored.data);
  }
}

@Module({ controllers: [UploadsController, PublicUploadsController] })
export class UploadsModule {}
