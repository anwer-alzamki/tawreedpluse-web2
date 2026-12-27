import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Category, Prisma } from '@prisma/client';
import { CacheKeys } from '../../common/cache/cache-keys';
import { CacheService } from '../../common/cache/cache.service';
import { pick, type Lang } from '../../common/decorators';
import { orderByFrom, pageArgs, paginated } from '../../common/utils/pagination';
import { slugify } from '../../common/utils/slug';
import { PrismaService } from '../../database/prisma.service';
import type { CategoryQueryDto, CreateCategoryDto, UpdateCategoryDto } from './dto/category.dto';

type WithCount = Category & { _count: { products: number; children: number } };
export type CategoryNode = WithCount & { children: CategoryNode[] };

function buildTree<T extends { id: string; parentId: string | null }>(rows: T[]): (T & { children: (T & { children: unknown[] })[] })[] {
  const map = new Map(rows.map((r) => [r.id, { ...r, children: [] as (T & { children: unknown[] })[] }]));
  const roots: (T & { children: (T & { children: unknown[] })[] })[] = [];
  for (const node of map.values()) {
    const parent = node.parentId ? map.get(node.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  // ------------------------------------------------------------------ admin
  async list(q: CategoryQueryDto) {
    const where: Prisma.CategoryWhereInput = {
      deletedAt: null,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.parentId === 'root' ? { parentId: null } : q.parentId ? { parentId: q.parentId } : {}),
      ...(q.search
        ? { OR: [{ nameEn: { contains: q.search, mode: 'insensitive' } }, { nameAr: { contains: q.search } }, { slug: { contains: q.search } }] }
        : {}),
    };
    const include = {
      parent: { select: { id: true, nameEn: true, nameAr: true } },
      _count: { select: { products: { where: { deletedAt: null } }, children: { where: { deletedAt: null } } } },
    } satisfies Prisma.CategoryInclude;
    if (q.tree) {
      const rows = await this.prisma.category.findMany({ where, include, orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }] });
      return buildTree(rows);
    }
    const [items, total] = await this.prisma.$transaction([
      this.prisma.category.findMany({
        where,
        include,
        orderBy: orderByFrom(q.sortBy, q.sortOrder, ['sortOrder', 'nameEn', 'createdAt'], { sortOrder: 'asc' }),
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.category.count({ where }),
    ]);
    return paginated(items, total, q.page, q.limit);
  }

  async get(id: string) {
    const c = await this.prisma.category.findFirst({
      where: { id, deletedAt: null },
      include: {
        parent: { select: { id: true, nameEn: true, nameAr: true } },
        children: { where: { deletedAt: null }, orderBy: { sortOrder: 'asc' } },
        _count: { select: { products: { where: { deletedAt: null } } } },
      },
    });
    if (!c) throw new NotFoundException('Category not found');
    return c;
  }

  async create(dto: CreateCategoryDto) {
    if (dto.parentId) await this.assertParent(dto.parentId);
    const slug = dto.slug ?? slugify(dto.nameEn);
    await this.assertSlugFree(slug);
    const c = await this.prisma.category.create({ data: { ...dto, slug } });
    await this.cache.delByPrefix(CacheKeys.catalog);
    return c;
  }

  async update(id: string, dto: UpdateCategoryDto) {
    await this.get(id);
    if (dto.parentId) {
      if (dto.parentId === id) throw new BadRequestException('A category cannot be its own parent');
      await this.assertParent(dto.parentId);
      if (await this.isDescendant(dto.parentId, id)) throw new BadRequestException('Cannot move a category under its own descendant');
    }
    if (dto.slug) await this.assertSlugFree(dto.slug, id);
    const c = await this.prisma.category.update({ where: { id }, data: dto });
    await this.cache.delByPrefix(CacheKeys.catalog);
    return c;
  }

  async remove(id: string) {
    const c = await this.get(id);
    if (c._count.products > 0) throw new BadRequestException(`Category has ${c._count.products} product(s); move or delete them first`);
    if (c.children.length > 0) throw new BadRequestException('Category has sub-categories; delete or move them first');
    await this.prisma.category.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false, slug: `${c.slug}-deleted-${Date.now()}` },
    });
    await this.cache.delByPrefix(CacheKeys.catalog);
    return { id, deleted: true };
  }

  async reorder(ids: string[]) {
    await this.prisma.$transaction(ids.map((id, i) => this.prisma.category.update({ where: { id }, data: { sortOrder: i } })));
    await this.cache.delByPrefix(CacheKeys.catalog);
    return { reordered: ids.length };
  }

  // ------------------------------------------------------------------ mobile
  async publicTree(lang: Lang) {
    return this.cache.wrap(`${CacheKeys.catalog}categories:${lang}`, 300, async () => {
      const rows = await this.prisma.category.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }],
        include: { _count: { select: { products: { where: { deletedAt: null, status: 'ACTIVE' } } } } },
      });
      return buildTree(rows.map((c) => this.toPublic(c, lang)));
    });
  }

  async publicGet(idOrSlug: string, lang: Lang) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(idOrSlug);
    const c = await this.prisma.category.findFirst({
      where: { deletedAt: null, isActive: true, ...(isUuid ? { id: idOrSlug } : { slug: idOrSlug }) },
      include: {
        _count: { select: { products: { where: { deletedAt: null, status: 'ACTIVE' } } } },
        children: {
          where: { deletedAt: null, isActive: true },
          orderBy: { sortOrder: 'asc' },
          include: { _count: { select: { products: { where: { deletedAt: null, status: 'ACTIVE' } } } } },
        },
        parent: true,
      },
    });
    if (!c) throw new NotFoundException('Category not found');
    return {
      ...this.toPublic(c, lang),
      parent: c.parent && c.parent.isActive ? this.toPublic({ ...c.parent, _count: { products: 0 } }, lang) : null,
      children: c.children.map((ch) => this.toPublic(ch, lang)),
    };
  }

  private toPublic(c: Category & { _count: { products: number } }, lang: Lang) {
    return {
      id: c.id,
      parentId: c.parentId,
      slug: c.slug,
      name: pick(lang, c.nameEn, c.nameAr),
      nameEn: c.nameEn,
      nameAr: c.nameAr,
      description: pick(lang, c.descriptionEn, c.descriptionAr),
      image: c.image,
      icon: c.icon,
      sortOrder: c.sortOrder,
      productCount: c._count.products,
    };
  }

  // ------------------------------------------------------------------ helpers
  private async assertParent(parentId: string) {
    const p = await this.prisma.category.findFirst({ where: { id: parentId, deletedAt: null } });
    if (!p) throw new BadRequestException('Parent category not found');
  }

  private async assertSlugFree(slug: string, exceptId?: string) {
    const existing = await this.prisma.category.findUnique({ where: { slug } });
    if (existing && existing.id !== exceptId) throw new ConflictException('Slug already in use');
  }

  /** true when `candidateId` is `ancestorId` or below it. */
  private async isDescendant(candidateId: string, ancestorId: string): Promise<boolean> {
    let current: string | null = candidateId;
    for (let depth = 0; current && depth < 20; depth++) {
      if (current === ancestorId) return true;
      const row: { parentId: string | null } | null = await this.prisma.category.findUnique({ where: { id: current }, select: { parentId: true } });
      current = row?.parentId ?? null;
    }
    return false;
  }
}
