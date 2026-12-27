import { MediaRole, MediaType, Prisma, VirtualTryOnType } from '@prisma/client';
import { pick, type Lang } from '../../common/decorators';

/**
 * Beauty Studio helpers shared by the admin and public product APIs.
 *
 * Media roles: MAIN and HERO form the product gallery. Every pre-existing "images" output
 * (card `image`/`images`, detail `gallery`, admin thumbnails, order snapshots, exports) is
 * limited to these roles so try-on bases, masks and variant swatches never leak into them.
 */
export const GALLERY_ROLES: readonly MediaRole[] = [MediaRole.MAIN, MediaRole.HERO];

/** Prisma filter for gallery images. Use it wherever a product's "images" are read. */
export const GALLERY_IMAGE_WHERE = { role: { in: [MediaRole.MAIN, MediaRole.HERO] } } satisfies Prisma.ProductImageWhereInput;

/** Roles that accept video files (application video, try-on preview video). */
export const VIDEO_ROLES: readonly MediaRole[] = [MediaRole.APPLICATION, MediaRole.TRY_ON_PREVIEW];

/** Gallery images shown in the dashboard and mobile carousels (existing limit). */
export const MAX_GALLERY_IMAGES = 15;
/** All media of one product, including variant swatches and try-on assets. */
export const MAX_PRODUCT_MEDIA = 100;

export const isGalleryRole = (role: MediaRole) => GALLERY_ROLES.includes(role);

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * The shade hex of a variant. COLOR variants already store it in `value` (e.g. "#C76B78"),
 * so it is derived instead of duplicated. Returns "#RRGGBB" upper-case, or null when the
 * variant is not a colour or its value is not a valid hex.
 */
export function hexColorOf(v: { type: string; value: string }): string | null {
  if (v.type !== 'COLOR') return null;
  const value = v.value.trim();
  if (!HEX.test(value)) return null;
  const digits = value.slice(1).toUpperCase();
  return `#${digits.length === 3 ? [...digits].map((c) => c + c).join('') : digits}`;
}

/** Shade name of a COLOR variant: its localized title. Null for size / volume variants. */
export function shadeNameOf(v: { type: string; titleEn: string; titleAr: string }, lang: Lang): string | null {
  return v.type === 'COLOR' ? pick(lang, v.titleEn, v.titleAr) : null;
}

export interface MediaRow {
  id: string;
  url: string;
  role: MediaRole;
  mediaType: MediaType;
  altText: string | null;
  sortOrder: number;
  variantId: string | null;
}

/** Fields selected for role-aware media in public responses (no storage keys). */
export const MEDIA_SELECT = {
  id: true,
  url: true,
  role: true,
  mediaType: true,
  altText: true,
  sortOrder: true,
  variantId: true,
} satisfies Prisma.ProductImageSelect;

export const toMedia = (m: MediaRow) => ({
  id: m.id,
  url: m.url,
  role: m.role,
  mediaType: m.mediaType,
  altText: m.altText,
  sortOrder: m.sortOrder,
  variantId: m.variantId,
});

export type MediaRef = { id: string; url: string; mediaType: MediaType } | null;

const ref = (m: MediaRow | undefined): MediaRef => (m ? { id: m.id, url: m.url, mediaType: m.mediaType } : null);

/**
 * Try-on configuration built only from uploaded product-level media (variantId = null).
 * Every asset is null until an admin uploads it; no URL is ever invented.
 * FACE try-on uses the face models from GET /beauty-studio/models for its base images and masks.
 */
export function buildTryOn(
  p: { isVirtualTryOnEnabled: boolean; virtualTryOnType: VirtualTryOnType | null },
  media: MediaRow[],
) {
  if (!p.virtualTryOnType || p.virtualTryOnType === VirtualTryOnType.NONE) return null;
  const own = media.filter((m) => m.variantId === null).sort((a, b) => a.sortOrder - b.sortOrder);
  const first = (role: MediaRole, type?: MediaType) => ref(own.find((m) => m.role === role && (!type || m.mediaType === type)));
  return {
    type: p.virtualTryOnType,
    enabled: p.isVirtualTryOnEnabled,
    usesFaceModels: p.virtualTryOnType === VirtualTryOnType.FACE,
    baseImage: first(MediaRole.TRY_ON_BASE, MediaType.IMAGE),
    maskImage: first(MediaRole.TRY_ON_MASK, MediaType.IMAGE),
    overlayImage: first(MediaRole.TRY_ON_OVERLAY, MediaType.IMAGE),
    previewImage: first(MediaRole.TRY_ON_PREVIEW, MediaType.IMAGE),
    previewVideo: first(MediaRole.TRY_ON_PREVIEW, MediaType.VIDEO),
    applicationImage: first(MediaRole.APPLICATION, MediaType.IMAGE),
    applicationVideo: first(MediaRole.APPLICATION, MediaType.VIDEO),
    textureImage: first(MediaRole.TEXTURE, MediaType.IMAGE),
  };
}
