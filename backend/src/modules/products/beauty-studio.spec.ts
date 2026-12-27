import { MediaRole, MediaType } from '@prisma/client';
import { GALLERY_IMAGE_WHERE, buildTryOn, hexColorOf, isGalleryRole, shadeNameOf, type MediaRow } from './beauty-studio';

const media = (over: Partial<MediaRow>): MediaRow => ({
  id: over.id ?? `m-${Math.random()}`,
  url: over.url ?? 'https://cdn.test/x.png',
  role: over.role ?? MediaRole.MAIN,
  mediaType: over.mediaType ?? MediaType.IMAGE,
  altText: null,
  sortOrder: over.sortOrder ?? 0,
  variantId: over.variantId ?? null,
});

describe('Beauty Studio helpers', () => {
  describe('hexColorOf (derived from COLOR variant value)', () => {
    it('returns upper-case #RRGGBB for colour variants', () => {
      expect(hexColorOf({ type: 'COLOR', value: '#c97b84' })).toBe('#C97B84');
      expect(hexColorOf({ type: 'COLOR', value: ' #E8B4B8 ' })).toBe('#E8B4B8');
    });
    it('expands 3-digit hex', () => {
      expect(hexColorOf({ type: 'COLOR', value: '#f0a' })).toBe('#FF00AA');
    });
    it('returns null for non-colour variants and non-hex values', () => {
      expect(hexColorOf({ type: 'VOLUME', value: '50ml' })).toBeNull();
      expect(hexColorOf({ type: 'SIZE', value: '#FFFFFF' })).toBeNull();
      expect(hexColorOf({ type: 'COLOR', value: 'Rose' })).toBeNull();
      expect(hexColorOf({ type: 'COLOR', value: '#GGGGGG' })).toBeNull();
    });
  });

  it('shadeNameOf uses the localized title for COLOR variants only', () => {
    const v = { type: 'COLOR', titleEn: 'Rose Nude', titleAr: 'نود وردي' };
    expect(shadeNameOf(v, 'en')).toBe('Rose Nude');
    expect(shadeNameOf(v, 'ar')).toBe('نود وردي');
    expect(shadeNameOf({ ...v, type: 'VOLUME' }, 'en')).toBeNull();
  });

  it('treats only MAIN and HERO as gallery roles', () => {
    expect(GALLERY_IMAGE_WHERE.role.in).toEqual(['MAIN', 'HERO']);
    for (const role of Object.values(MediaRole)) expect(isGalleryRole(role)).toBe(role === 'MAIN' || role === 'HERO');
  });

  describe('buildTryOn', () => {
    it('is null for products without Beauty Studio metadata or with type NONE', () => {
      expect(buildTryOn({ isVirtualTryOnEnabled: false, virtualTryOnType: null }, [media({})])).toBeNull();
      expect(buildTryOn({ isVirtualTryOnEnabled: false, virtualTryOnType: 'NONE' }, [])).toBeNull();
    });

    it('returns null assets (never invented URLs) until media is uploaded', () => {
      const t = buildTryOn({ isVirtualTryOnEnabled: true, virtualTryOnType: 'LIP' }, [media({ role: MediaRole.MAIN })]);
      expect(t).toEqual({
        type: 'LIP',
        enabled: true,
        usesFaceModels: false,
        baseImage: null,
        maskImage: null,
        overlayImage: null,
        previewImage: null,
        previewVideo: null,
        applicationImage: null,
        applicationVideo: null,
        textureImage: null,
      });
    });

    it('picks product-level assets by role and media type, ignoring variant media', () => {
      const t = buildTryOn({ isVirtualTryOnEnabled: true, virtualTryOnType: 'NAIL' }, [
        media({ id: 'base2', role: MediaRole.TRY_ON_BASE, sortOrder: 2 }),
        media({ id: 'base1', role: MediaRole.TRY_ON_BASE, sortOrder: 1 }),
        media({ id: 'mask', role: MediaRole.TRY_ON_MASK }),
        media({ id: 'shade-preview', role: MediaRole.TRY_ON_PREVIEW, variantId: 'v1' }),
        media({ id: 'video', role: MediaRole.TRY_ON_PREVIEW, mediaType: MediaType.VIDEO }),
      ]);
      expect(t?.baseImage?.id).toBe('base1');
      expect(t?.maskImage?.id).toBe('mask');
      expect(t?.previewImage).toBeNull(); // only a variant-specific preview exists
      expect(t?.previewVideo).toEqual({ id: 'video', url: 'https://cdn.test/x.png', mediaType: 'VIDEO' });
    });

    it('flags FACE try-on as using face models, and exposes skincare application/texture assets', () => {
      expect(buildTryOn({ isVirtualTryOnEnabled: true, virtualTryOnType: 'FACE' }, [])?.usesFaceModels).toBe(true);
      const s = buildTryOn({ isVirtualTryOnEnabled: false, virtualTryOnType: 'SKINCARE' }, [
        media({ id: 'app', role: MediaRole.APPLICATION }),
        media({ id: 'app-video', role: MediaRole.APPLICATION, mediaType: MediaType.VIDEO }),
        media({ id: 'tex', role: MediaRole.TEXTURE }),
      ]);
      expect(s?.enabled).toBe(false);
      expect([s?.applicationImage?.id, s?.applicationVideo?.id, s?.textureImage?.id]).toEqual(['app', 'app-video', 'tex']);
    });
  });
});
