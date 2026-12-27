import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';

export const IS_PUBLIC_KEY = 'tawreed:isPublic';
export const AUDIENCE_KEY = 'tawreed:audience';
export const PERMISSIONS_KEY = 'tawreed:permissions';
export const RAW_RESPONSE_KEY = 'tawreed:rawResponse';

export type Audience = 'admin' | 'customer';

/** Route does not require authentication. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Bypass the JSON envelope TransformInterceptor (e.g. plain-text webhook verification). */
export const RawResponse = () => SetMetadata(RAW_RESPONSE_KEY, true);

/** Staff-only controller: requires an admin access token. Combine with @RequirePermissions. */
export const AdminApi = (tag: string) =>
  applyDecorators(
    SetMetadata(AUDIENCE_KEY, 'admin' satisfies Audience),
    ApiTags(`Admin · ${tag}`),
    ApiBearerAuth('admin'),
    ApiUnauthorizedResponse({ description: 'Missing or invalid admin token' }),
    ApiForbiddenResponse({ description: 'Missing permission' }),
  );

/** Customer (Flutter) controller: requires a customer access token unless @Public. */
export const CustomerApi = (tag: string) =>
  applyDecorators(
    SetMetadata(AUDIENCE_KEY, 'customer' satisfies Audience),
    ApiTags(`Mobile · ${tag}`),
    ApiBearerAuth('customer'),
  );

/** All listed permissions are required (SUPER_ADMIN bypasses). */
export const RequirePermissions = (...permissions: string[]) => SetMetadata(PERMISSIONS_KEY, permissions);
