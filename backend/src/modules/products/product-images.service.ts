import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { MediaRole, MediaType } from '@prisma/client';
import { StorageService } from '../../common/storage/storage.service';
import { validateUpload, type AllowedKind } from '../../common/storage/file-validation';
import { PrismaService } from '../../database/prisma.service';
import { GALLERY_IMAGE_WHERE, MAX_GALLERY_IMAGES, MAX_PRODUCT_MEDIA, VIDEO_ROLES, isGalleryRole } from './beauty-studio';
import type { MediaFieldsDto, UpdateImageDto } from './dto/product.dto';
import { ProductsService } from './products.service';

interface NewMedia {
  url: string;
  storageKey: string | null;
  mediaType: MediaType;
}

/**
 * Product media: the gallery (roles MAIN/HERO, unchanged behaviour) plus Beauty Studio
 * assets (application/texture images, variant swatches, try-on bases, masks, overlays, videos).
 * Requests without a role behave exactly as before: MAIN gallery images.
 */
@Injectable()
export class ProductImagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly products: ProductsService,
  ) {}

  private async assertProduct(productId: string) {
    const p = await this.prisma.product.findFirst({ where: { id: productId, deletedAt: null }, select: { id: true } });
    if (!p) throw new NotFoundException('Product not found');
    const [gallery, total] = await Promise.all([
      this.prisma.productImage.count({ where: { productId, ...GALLERY_IMAGE_WHERE } }),
      this.prisma.productImage.count({ where: { productId } }),
    ]);
    return { gallery, total };
  }

  /** Validates role / variant / media-type combinations. */
  private async assertMediaRules(productId: string, m: { role: MediaRole; variantId: string | null; mediaType: MediaType }) {
    if (isGalleryRole(m.role) && m.variantId) {
      throw new BadRequestException('Gallery images (MAIN, HERO) belong to the product; use role VARIANT for shade images');
    }
    if (m.role === MediaRole.VARIANT && !m.variantId) throw new BadRequestException('variantId is required for role VARIANT');
    if (m.mediaType === MediaType.VIDEO && !VIDEO_ROLES.includes(m.role)) {
      throw new BadRequestException(`Videos are only allowed for roles ${VIDEO_ROLES.join(', ')}`);
    }
    if (m.variantId) {
      const v = await this.prisma.productVariant.findFirst({ where: { id: m.variantId, productId }, select: { id: true } });
      if (!v) throw new BadRequestException('variantId must be a variant of this product');
    }
  }

  private assertLimits(role: MediaRole, adding: number, counts: { gallery: number; total: number }) {
    if (isGalleryRole(role) && counts.gallery + adding > MAX_GALLERY_IMAGES) {
      throw new BadRequestException(`A product can have at most ${MAX_GALLERY_IMAGES} images`);
    }
    if (counts.total + adding > MAX_PRODUCT_MEDIA) throw new BadRequestException(`A product can have at most ${MAX_PRODUCT_MEDIA} media files`);
  }

  async upload(productId: string, files: Express.Multer.File[], fields: MediaFieldsDto = {}) {
    if (!files?.length) throw new BadRequestException('Attach at least one image in field "files"');
    const role = fields.role ?? MediaRole.MAIN;
    const variantId = fields.variantId ?? null;
    const counts = await this.assertProduct(productId);
    this.assertLimits(role, files.length, counts);
    // Validate all before storing any. Video is only accepted for roles that support it.
    const kinds: AllowedKind[] = VIDEO_ROLES.includes(role) ? ['image', 'video'] : ['image'];
    const checked = files.map((f) => ({ file: f, ...validateUpload(f, kinds, this.storage.maxBytes) }));
    for (const c of checked) {
      await this.assertMediaRules(productId, { role, variantId, mediaType: c.kind === 'video' ? MediaType.VIDEO : MediaType.IMAGE });
    }
    const stored: NewMedia[] = [];
    for (const c of checked) {
      const s = await this.storage.save(c.file.buffer, { folder: 'products', ext: c.ext, mime: c.mime });
      stored.push({ url: s.url, storageKey: s.key, mediaType: c.kind === 'video' ? MediaType.VIDEO : MediaType.IMAGE });
    }
    return this.attach(productId, stored, { role, variantId, altText: fields.altText ?? null }, counts);
  }

  async addUrls(productId: string, urls: string[], fields: MediaFieldsDto & { mediaType?: MediaType } = {}) {
    const role = fields.role ?? MediaRole.MAIN;
    const variantId = fields.variantId ?? null;
    const mediaType = fields.mediaType ?? MediaType.IMAGE;
    const counts = await this.assertProduct(productId);
    this.assertLimits(role, urls.length, counts);
    await this.assertMediaRules(productId, { role, variantId, mediaType });
    return this.attach(
      productId,
      urls.map((url) => ({ url, storageKey: null, mediaType })),
      { role, variantId, altText: fields.altText ?? null },
      counts,
    );
  }

  private async attach(
    productId: string,
    media: NewMedia[],
    meta: { role: MediaRole; variantId: string | null; altText: string | null },
    counts: { gallery: number; total: number },
  ) {
    // Only gallery images can be primary; the first gallery image of a product becomes primary (as before).
    const gallery = isGalleryRole(meta.role);
    const base = gallery ? counts.gallery : await this.prisma.productImage.count({ where: { productId, role: meta.role } });
    await this.prisma.productImage.createMany({
      data: media.map((m, i) => ({
        productId,
        ...m,
        role: meta.role,
        variantId: meta.variantId,
        altText: meta.altText,
        sortOrder: base + i,
        isPrimary: gallery && counts.gallery === 0 && i === 0,
      })),
    });
    await this.products.invalidate();
    return this.list(productId);
  }

  /** All media of the product (gallery first), each with its role. */
  list(productId: string) {
    return this.prisma.productImage.findMany({ where: { productId }, orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  async update(productId: string, imageId: string, dto: UpdateImageDto) {
    const img = await this.prisma.productImage.findFirst({ where: { id: imageId, productId } });
    if (!img) throw new NotFoundException('Image not found');
    const role = dto.role ?? img.role;
    const variantId = dto.variantId === undefined ? img.variantId : dto.variantId;
    await this.assertMediaRules(productId, { role, variantId, mediaType: img.mediaType });
    if (dto.isPrimary && !isGalleryRole(role)) throw new BadRequestException('Only gallery images (MAIN, HERO) can be primary');
    let firstGalleryImage = false;
    if (isGalleryRole(role) && !isGalleryRole(img.role)) {
      const counts = await this.assertProduct(productId);
      this.assertLimits(role, 1, { ...counts, total: counts.total - 1 });
      firstGalleryImage = counts.gallery === 0; // the first gallery image becomes primary, as on upload
    }
    // Moving the primary image out of the gallery hands "primary" to the next gallery image.
    const losesPrimary = img.isPrimary && !isGalleryRole(role);
    await this.prisma.$transaction([
      ...(dto.isPrimary ? [this.prisma.productImage.updateMany({ where: { productId }, data: { isPrimary: false } })] : []),
      this.prisma.productImage.update({
        where: { id: imageId },
        data: { altText: dto.altText, role, variantId, isPrimary: losesPrimary ? false : firstGalleryImage || dto.isPrimary },
      }),
    ]);
    if (losesPrimary) await this.promoteNextPrimary(productId);
    await this.products.invalidate();
    return this.list(productId);
  }

  async remove(productId: string, imageId: string) {
    const img = await this.prisma.productImage.findFirst({ where: { id: imageId, productId } });
    if (!img) throw new NotFoundException('Image not found');
    await this.prisma.productImage.delete({ where: { id: imageId } });
    if (img.isPrimary) await this.promoteNextPrimary(productId);
    await this.storage.remove(img.storageKey);
    await this.products.invalidate();
    return this.list(productId);
  }

  private async promoteNextPrimary(productId: string) {
    const next = await this.prisma.productImage.findFirst({ where: { productId, ...GALLERY_IMAGE_WHERE }, orderBy: { sortOrder: 'asc' } });
    if (next) await this.prisma.productImage.update({ where: { id: next.id }, data: { isPrimary: true } });
  }

  async reorder(productId: string, ids: string[]) {
    const owned = await this.prisma.productImage.count({ where: { productId, id: { in: ids } } });
    if (owned !== ids.length) throw new BadRequestException('Image list contains images of another product');
    await this.prisma.$transaction(ids.map((id, i) => this.prisma.productImage.update({ where: { id }, data: { sortOrder: i } })));
    await this.products.invalidate();
    return this.list(productId);
  }
}
