import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { FaceModel, Prisma, SkinTone } from '@prisma/client';
import { CacheKeys } from '../../common/cache/cache-keys';
import { CacheService } from '../../common/cache/cache.service';
import { pick, type Lang } from '../../common/decorators';
import { pageArgs, paginated } from '../../common/utils/pagination';
import { PrismaService } from '../../database/prisma.service';
import type { AdminFaceModelQueryDto, CreateFaceModelDto, UpdateFaceModelDto } from './dto/face-model.dto';

/** Face models for powder / foundation / blush / highlighter / bronzer try-on. */
@Injectable()
export class FaceModelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  /** Mobile shape. Image and mask URLs are returned as stored (null until uploaded). */
  toPublic(m: FaceModel, lang: Lang) {
    return {
      id: m.id,
      name: pick(lang, m.nameEn, m.nameAr),
      nameEn: m.nameEn,
      nameAr: m.nameAr,
      skinTone: m.skinTone,
      baseImage: m.baseImageUrl,
      faceMask: m.faceMaskUrl,
      cheekMask: m.cheekMaskUrl,
      highlightMask: m.highlightMaskUrl,
      contourMask: m.contourMaskUrl,
      sortOrder: m.sortOrder,
    };
  }

  /** Active models, cached briefly; admin mutations clear the catalog cache. */
  listPublic(lang: Lang, skinTone?: SkinTone) {
    return this.cache.wrap(`${CacheKeys.catalog}face-models:${lang}:${skinTone ?? 'all'}`, 300, async () => {
      const rows = await this.prisma.faceModel.findMany({
        where: { isActive: true, ...(skinTone ? { skinTone } : {}) },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      return rows.map((m) => this.toPublic(m, lang));
    });
  }

  // ---------------------------------------------------------------- admin
  async list(q: AdminFaceModelQueryDto) {
    const where: Prisma.FaceModelWhereInput = {
      ...(q.skinTone ? { skinTone: q.skinTone } : {}),
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search ? { OR: [{ nameEn: { contains: q.search, mode: 'insensitive' } }, { nameAr: { contains: q.search } }] } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.faceModel.findMany({ where, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], ...pageArgs(q.page, q.limit) }),
      this.prisma.faceModel.count({ where }),
    ]);
    return paginated(rows, total, q.page, q.limit);
  }

  async get(id: string) {
    const row = await this.prisma.faceModel.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Face model not found');
    return row;
  }

  async create(dto: CreateFaceModelDto) {
    const sortOrder = dto.sortOrder ?? (await this.prisma.faceModel.count());
    const row = await this.prisma.faceModel.create({ data: { ...dto, sortOrder } });
    await this.invalidate();
    return row;
  }

  async update(id: string, dto: UpdateFaceModelDto) {
    await this.get(id);
    const row = await this.prisma.faceModel.update({ where: { id }, data: dto });
    await this.invalidate();
    return row;
  }

  setActive(id: string, isActive: boolean) {
    return this.update(id, { isActive });
  }

  async remove(id: string) {
    const res = await this.prisma.faceModel.deleteMany({ where: { id } });
    if (!res.count) throw new NotFoundException('Face model not found');
    await this.invalidate();
    return { id, deleted: true };
  }

  async reorder(ids: string[]) {
    const unique = [...new Set(ids)];
    const found = await this.prisma.faceModel.count({ where: { id: { in: unique } } });
    if (found !== unique.length) throw new BadRequestException('Unknown face model id in list');
    await this.prisma.$transaction(unique.map((id, i) => this.prisma.faceModel.update({ where: { id }, data: { sortOrder: i } })));
    await this.invalidate();
    return { reordered: unique.length };
  }

  private invalidate() {
    return this.cache.delByPrefix(CacheKeys.catalog);
  }
}
