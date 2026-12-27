import { DeliveryMethod } from '@prisma/client';

export const DELIVERY_PHONE_RULE = /^\+?[0-9]{8,15}$/;
export const DELIVERY_PHONE_MESSAGE = 'contactPhone must be 8-15 digits, optionally starting with +';

export interface DefaultDeliveryMethodMeta {
  method: DeliveryMethod;
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  fee: string;
  isEnabled: boolean;
  sortOrder: number;
}

export const DEFAULT_DELIVERY_METHODS: readonly DefaultDeliveryMethodMeta[] = [
  {
    method: DeliveryMethod.HOME_DELIVERY,
    nameEn: 'Home Delivery',
    nameAr: 'توصيل للمنزل',
    descriptionEn: 'Deliver directly to your home or business address',
    descriptionAr: 'التوصيل مباشرة إلى عنوان منزلك أو متجرك',
    fee: '0.00',
    isEnabled: true,
    sortOrder: 0,
  },
  {
    method: DeliveryMethod.PICKUP_POINT,
    nameEn: 'Pickup Point',
    nameAr: 'نقطة استلام',
    descriptionEn: 'Collect your order from a registered pickup point',
    descriptionAr: 'استلم طلبك من إحدى نقاط الاستلام المعتمدة',
    fee: '0.00',
    isEnabled: true,
    sortOrder: 1,
  },
  {
    method: DeliveryMethod.CUSTOM_LOCATION,
    nameEn: 'Custom Location',
    nameAr: 'موقع مخصص',
    descriptionEn: 'Deliver to a custom meeting or drop-off location',
    descriptionAr: 'التوصيل إلى موقع مخصص أو نقطة التقاء',
    fee: '0.00',
    isEnabled: true,
    sortOrder: 2,
  },
] as const;

export const DELIVERY_METHOD_BY_KEY = new Map<DeliveryMethod, DefaultDeliveryMethodMeta>(
  DEFAULT_DELIVERY_METHODS.map((m) => [m.method, m]),
);

