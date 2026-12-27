import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Brand, Prisma } from '@prisma/client';
import { CacheKeys } from '../../common/cache/cache-keys';
import { CacheService } from '../../common/cache/cache.service';
import { pick, type Lang } from '../../common/decorators';
import { orderByFrom, pageArgs, paginated } from '../../common/utils/pagination';
import { slugify } from '../../common/utils/slug';
import { PrismaService } from '../../database/prisma.service';
import type { BrandQueryDto, CreateBrandDto, UpdateBrandDto } from './dto/brand.dto';

const ACTIVE_PRODUCTS = { where: { deletedAt: null, status: 'ACTIVE' as const } };

@Injectable()
export class BrandsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async list(q: BrandQueryDto) {
    const where: Prisma.BrandWhereInput = {
      deletedAt: null,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { countryOfOrigin: { contains: q.search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.brand.findMany({
        where,
        include: { _count: { select: { products: { where: { deletedAt: null } } } } },
        orderBy: orderByFrom(q.sortBy, q.sortOrder, ['name', 'createdAt', 'countryOfOrigin'], { name: 'asc' }),
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.brand.count({ where }),
    ]);
    return paginated(items, total, q.page, q.limit);
  }

  async get(id: string) {
    const b = await this.prisma.brand.findFirst({
      where: { id, deletedAt: null },
      include: {
        _count: { select: { products: { where: { deletedAt: null } } } },
        products: {
          where: { deletedAt: null },
          take: 50,
          orderBy: { createdAt: 'desc' },
          select: { id: true, sku: true, nameEn: true, nameAr: true, currency: true, sellingPrice: true, sellingPriceYER: true, stockQuantity: true, status: true, images: { where: { isPrimary: true }, take: 1, select: { url: true } } },
        },
      },
    });
    if (!b) throw new NotFoundException('Brand not found');
    return b;
  }

  async create(dto: CreateBrandDto) {
    const slug = dto.slug ?? slugify(dto.name);
    await this.assertUnique(dto.name, slug);
    const b = await this.prisma.brand.create({ data: { ...dto, slug } });
    await this.cache.delByPrefix(CacheKeys.catalog);
    return b;
  }

  async update(id: string, dto: UpdateBrandDto) {
    await this.get(id);
    await this.assertUnique(dto.name, dto.slug, id);
    const b = await this.prisma.brand.update({ where: { id }, data: dto });
    await this.cache.delByPrefix(CacheKeys.catalog);
    return b;
  }

  async remove(id: string) {
    const b = await this.get(id);
    if (b._count.products > 0) throw new BadRequestException(`Brand has ${b._count.products} product(s); reassign or delete them first`);
    const suffix = `-deleted-${Date.now()}`;
    await this.prisma.brand.update({ where: { id }, data: { deletedAt: new Date(), isActive: false, name: b.name + suffix, slug: b.slug + suffix } });
    await this.cache.delByPrefix(CacheKeys.catalog);
    return { id, deleted: true };
  }

  publicList(lang: Lang) {
    return this.cache.wrap(`${CacheKeys.catalog}brands:${lang}`, 300, async () => {
      const rows = await this.prisma.brand.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: { name: 'asc' },
        include: { _count: { select: { products: ACTIVE_PRODUCTS } } },
      });
      return rows.map((b) => this.toPublic(b, lang));
    });
  }

  async publicGet(idOrSlug: string, lang: Lang) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(idOrSlug);
    const b = await this.prisma.brand.findFirst({
      where: { deletedAt: null, isActive: true, ...(isUuid ? { id: idOrSlug } : { slug: idOrSlug }) },
      include: { _count: { select: { products: ACTIVE_PRODUCTS } } },
    });
    if (!b) throw new NotFoundException('Brand not found');
    return this.toPublic(b, lang);
  }

  private toPublic(b: Brand & { _count: { products: number } }, lang: Lang) {
    return {
      id: b.id,
      slug: b.slug,
      name: b.name,
      logo: b.logo,
      description: pick(lang, b.descriptionEn, b.descriptionAr),
      countryOfOrigin: b.countryOfOrigin,
      website: b.website,
      productCount: b._count.products,
    };
  }

  private async assertUnique(name?: string, slug?: string, exceptId?: string) {
    if (!name && !slug) return;
    const clash = await this.prisma.brand.findFirst({
      where: { id: exceptId ? { not: exceptId } : undefined, OR: [...(name ? [{ name: { equals: name, mode: 'insensitive' as const } }] : []), ...(slug ? [{ slug }] : [])] },
    });
    if (clash) throw new ConflictException('A brand with this name or slug already exists');
  }
}
