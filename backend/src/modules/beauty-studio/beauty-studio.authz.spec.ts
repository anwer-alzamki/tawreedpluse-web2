import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AUDIENCE_KEY, IS_PUBLIC_KEY, PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { AdminProductsController, ProductsController } from '../products/products.controller';
import { AdminFaceModelsController, BeautyStudioController } from './beauty-studio.controller';

const reflector = new Reflector();
type Ctor = { prototype: object; name: string };
const handler = (ctrl: Ctor, name: string) => (ctrl.prototype as Record<string, () => unknown>)[name];
const meta = <T>(key: string, ctrl: Ctor, name: string) => reflector.getAllAndOverride<T>(key, [handler(ctrl, name), ctrl as never]);

function ctx(ctrl: Ctor, name: string, user: unknown): ExecutionContext {
  return {
    getHandler: () => handler(ctrl, name),
    getClass: () => ctrl,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

const admin = (permissions: string[]) => ({ type: 'admin', id: 'u1', permissions, isSuperAdmin: false });
const customer = { type: 'customer', id: 'c1' };

describe('Beauty Studio access control', () => {
  const guard = new PermissionsGuard(reflector);

  it('face model admin routes are admin-audience and need products:* permissions', () => {
    const expected: Record<string, string[]> = {
      list: ['products:view'],
      get: ['products:view'],
      create: ['products:create'],
      update: ['products:update'],
      status: ['products:update'],
      reorder: ['products:update'],
      remove: ['products:delete'],
    };
    for (const [name, perms] of Object.entries(expected)) {
      expect(meta(AUDIENCE_KEY, AdminFaceModelsController, name)).toBe('admin');
      expect(meta(IS_PUBLIC_KEY, AdminFaceModelsController, name)).toBeUndefined();
      expect(meta(PERMISSIONS_KEY, AdminFaceModelsController, name)).toEqual(perms);
    }
  });

  it('product metadata and media changes stay behind products:update / products:create', () => {
    for (const name of ['update', 'upload', 'addUrls', 'updateImage', 'removeImage', 'reorderImages', 'addVariant', 'updateVariant']) {
      expect(meta(AUDIENCE_KEY, AdminProductsController, name)).toBe('admin');
      expect(meta(PERMISSIONS_KEY, AdminProductsController, name)).toEqual(['products:update']);
    }
    expect(meta(PERMISSIONS_KEY, AdminProductsController, 'create')).toEqual(['products:create']);
  });

  it('the mobile endpoints are public, read-only and customer-audience', () => {
    expect(meta(IS_PUBLIC_KEY, BeautyStudioController, 'models')).toBe(true);
    expect(meta(AUDIENCE_KEY, BeautyStudioController, 'models')).toBe('customer');
    expect(Object.getOwnPropertyNames(BeautyStudioController.prototype).filter((n) => n !== 'constructor')).toEqual(['models']);
    expect(meta(IS_PUBLIC_KEY, ProductsController, 'get')).toBe(true);
  });

  it('rejects customers and staff without the permission; allows the right staff', () => {
    expect(() => guard.canActivate(ctx(AdminFaceModelsController, 'create', customer))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx(AdminFaceModelsController, 'create', admin(['products:view'])))).toThrow(/products:create/);
    expect(() => guard.canActivate(ctx(AdminProductsController, 'upload', admin(['products:view'])))).toThrow(/products:update/);
    expect(guard.canActivate(ctx(AdminFaceModelsController, 'create', admin(['products:create'])))).toBe(true);
    expect(guard.canActivate(ctx(AdminFaceModelsController, 'remove', { ...admin([]), isSuperAdmin: true }))).toBe(true);
  });
});
