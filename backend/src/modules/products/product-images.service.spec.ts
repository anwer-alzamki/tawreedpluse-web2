import { BadRequestException } from '@nestjs/common';
import { MediaRole } from '@prisma/client';
import { ProductImagesService } from './product-images.service';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'ascii'), Buffer.alloc(16)]);
const upload = (buffer: Buffer) => ({ buffer, size: buffer.length }) as Express.Multer.File;

function setup(opts: { gallery?: number; total?: number; variantOf?: Record<string, string> } = {}) {
  const variantOf = opts.variantOf ?? { v1: 'p1' };
  const prisma = {
    product: { findFirst: jest.fn().mockResolvedValue({ id: 'p1' }) },
    productVariant: {
      findFirst: jest.fn(async ({ where }: { where: { id: string; productId: string } }) =>
        variantOf[where.id] === where.productId ? { id: where.id } : null,
      ),
    },
    productImage: {
      count: jest.fn(async ({ where }: { where: { role?: unknown } }) => {
        if (where.role === undefined) return opts.total ?? opts.gallery ?? 0; // all media of the product
        return typeof where.role === 'object' ? (opts.gallery ?? 0) : 0; // gallery roles vs. one specific role
      }),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
    },
    $transaction: jest.fn(async (ops: unknown[]) => ops),
  };
  let n = 0;
  const storage = { maxBytes: 10 * 1024 * 1024, save: jest.fn(async () => ({ url: `https://cdn.shely.test/${++n}`, key: `products/${n}` })), remove: jest.fn() };
  const products = { invalidate: jest.fn() };
  const service = new ProductImagesService(prisma as never, storage as never, products as never);
  const created = () => prisma.productImage.createMany.mock.calls[0][0].data;
  return { service, prisma, storage, created };
}

describe('ProductImagesService (role-based media)', () => {
  it('keeps the previous behaviour without a role: MAIN gallery image, first one primary', async () => {
    const { service, created } = setup();
    await service.upload('p1', [upload(PNG), upload(PNG)]);
    expect(created()).toEqual([
      expect.objectContaining({ role: 'MAIN', mediaType: 'IMAGE', variantId: null, isPrimary: true, sortOrder: 0 }),
      expect.objectContaining({ role: 'MAIN', isPrimary: false, sortOrder: 1 }),
    ]);
  });

  it('stores try-on assets without making them primary', async () => {
    const { service, created } = setup({ gallery: 0 });
    await service.upload('p1', [upload(PNG)], { role: MediaRole.TRY_ON_MASK });
    expect(created()[0]).toMatchObject({ role: 'TRY_ON_MASK', isPrimary: false, variantId: null });
  });

  it('links variant images to a variant of the same product', async () => {
    const { service, created } = setup();
    await service.addUrls('p1', ['https://cdn.shely.test/swatch.png'], { role: MediaRole.VARIANT, variantId: 'v1' });
    expect(created()[0]).toMatchObject({ role: 'VARIANT', variantId: 'v1', storageKey: null, isPrimary: false });
  });

  it.each([
    [{ role: MediaRole.VARIANT }, /variantId is required/],
    [{ role: MediaRole.MAIN, variantId: 'v1' }, /Gallery images/],
    [{ role: MediaRole.VARIANT, variantId: 'v-of-other-product' }, /variant of this product/],
  ])('rejects invalid role/variant combinations %o', async (fields, message) => {
    const { service, storage } = setup({ variantOf: { v1: 'p1', 'v-of-other-product': 'p2' } });
    await expect(service.upload('p1', [upload(PNG)], fields)).rejects.toThrow(message);
    expect(storage.save).not.toHaveBeenCalled(); // nothing stored on validation failure
  });

  it('accepts videos only for APPLICATION and TRY_ON_PREVIEW', async () => {
    const ok = setup();
    await ok.service.upload('p1', [upload(MP4)], { role: MediaRole.APPLICATION });
    expect(ok.created()[0]).toMatchObject({ role: 'APPLICATION', mediaType: 'VIDEO' });

    const gallery = setup();
    await expect(gallery.service.upload('p1', [upload(MP4)])).rejects.toThrow(BadRequestException);
    await expect(gallery.service.addUrls('p1', ['https://cdn.shely.test/v.mp4'], { role: MediaRole.TEXTURE, mediaType: 'VIDEO' })).rejects.toThrow(/Videos are only allowed/);
  });

  it('applies the 15-image limit to the gallery only', async () => {
    const full = setup({ gallery: 15, total: 15 });
    await expect(full.service.upload('p1', [upload(PNG)])).rejects.toThrow('A product can have at most 15 images');
    await expect(full.service.upload('p1', [upload(PNG)], { role: MediaRole.TEXTURE })).resolves.toBeDefined();
  });

  it('refuses to make a non-gallery asset primary', async () => {
    const { service, prisma } = setup();
    prisma.productImage.findFirst.mockResolvedValue({ id: 'i1', productId: 'p1', role: 'TRY_ON_MASK', variantId: null, mediaType: 'IMAGE', isPrimary: false });
    await expect(service.update('p1', 'i1', { isPrimary: true })).rejects.toThrow(/Only gallery images/);
  });

  it('makes an asset primary when it becomes the first gallery image', async () => {
    const { service, prisma } = setup({ gallery: 0, total: 1 });
    prisma.productImage.findFirst.mockResolvedValue({ id: 'i1', productId: 'p1', role: 'TEXTURE', variantId: null, mediaType: 'IMAGE', isPrimary: false });
    await service.update('p1', 'i1', { role: MediaRole.MAIN });
    expect(prisma.productImage.update).toHaveBeenCalledWith({ where: { id: 'i1' }, data: expect.objectContaining({ role: 'MAIN', isPrimary: true }) });
  });

  it('hands "primary" to the next gallery image when the primary image leaves the gallery', async () => {
    const { service, prisma } = setup({ gallery: 2 });
    prisma.productImage.findFirst
      .mockResolvedValueOnce({ id: 'i1', productId: 'p1', role: 'MAIN', variantId: null, mediaType: 'IMAGE', isPrimary: true })
      .mockResolvedValueOnce({ id: 'i2' });
    await service.update('p1', 'i1', { role: MediaRole.APPLICATION });
    expect(prisma.productImage.update).toHaveBeenCalledWith({ where: { id: 'i1' }, data: expect.objectContaining({ role: 'APPLICATION', isPrimary: false }) });
    expect(prisma.productImage.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: { productId: 'p1', role: { in: ['MAIN', 'HERO'] } } }));
    expect(prisma.productImage.update).toHaveBeenLastCalledWith({ where: { id: 'i2' }, data: { isPrimary: true } });
  });
});
