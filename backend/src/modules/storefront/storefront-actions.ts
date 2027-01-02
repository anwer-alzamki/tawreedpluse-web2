export interface SmartActionButton {
  id: string;
  label: string;
  value: string;
}

export interface SlotGuards {
  hasName: boolean;
  hasBusinessActivity: boolean;
  hasNormalizedPhone: boolean;
  hasAddress: boolean;
  hasPaymentMethod: boolean;
}

export type SmartActionIntent =
  | 'fulfillment'
  | 'payment'
  | 'cart_confirmation'
  | 'awaiting_confirmation'
  | 'post_order'
  | 'none';

export function deriveSmartActions(
  orderState: string | undefined,
  intent: SmartActionIntent,
  lang: 'ar' | 'en',
  context?: { hasItems?: boolean; hasCreatedOrder?: boolean },
): SmartActionButton[] {
  const isAr = lang === 'ar';

  if (intent === 'post_order' || context?.hasCreatedOrder) {
    return isAr
      ? [
          { id: 'check_my_order', label: 'التأكد من طلبي', value: 'التأكد من طلبي' },
          { id: 'browse_offers', label: 'إضافة طلب جديد', value: 'إضافة طلب جديد' },
        ]
      : [
          { id: 'check_my_order', label: 'Check My Order', value: 'Check My Order' },
          { id: 'browse_offers', label: 'New Order', value: 'New Order' },
        ];
  }

  if (
    (intent === 'awaiting_confirmation' || orderState === 'AWAITING_CONFIRMATION') &&
    context?.hasItems !== false
  ) {
    return isAr
      ? [
          { id: 'confirm_order', label: 'تأكيد الطلب', value: 'تأكيد الطلب' },
          { id: 'edit_address', label: 'تعديل العنوان', value: 'تعديل العنوان' },
          { id: 'change_payment', label: 'تغيير طريقة الدفع', value: 'تغيير طريقة الدفع' },
        ]
      : [
          { id: 'confirm_order', label: 'Confirm Order', value: 'Confirm Order' },
          { id: 'edit_address', label: 'Edit Address', value: 'Edit Address' },
          { id: 'change_payment', label: 'Change Payment', value: 'Change Payment' },
        ];
  }

  if (intent === 'payment' || orderState === 'AWAITING_PAYMENT_METHOD') {
    return isAr
      ? [
          { id: 'PAY_COD', label: 'الدفع عند الاستلام', value: 'الدفع عند الاستلام' },
          { id: 'PAY_KURAIMI', label: 'محفظة / الكريمي', value: 'محفظة / الكريمي' },
          { id: 'PAY_BANK_TRANSFER', label: 'تحويل بنكي', value: 'تحويل بنكي' },
        ]
      : [
          { id: 'PAY_COD', label: 'Cash on Delivery', value: 'Cash on Delivery' },
          { id: 'PAY_KURAIMI', label: 'Kuraimi', value: 'Kuraimi' },
          { id: 'PAY_BANK_TRANSFER', label: 'Bank Transfer', value: 'Bank Transfer' },
        ];
  }

  if (intent === 'cart_confirmation') {
    return isAr
      ? [
          { id: 'confirm_cart', label: 'تأكيد السلة', value: 'تأكيد السلة' },
          { id: 'edit_cart', label: 'تعديل السلة', value: 'تعديل السلة' },
          { id: 'add_more_items', label: 'إضافة منتج', value: 'إضافة منتج' },
        ]
      : [
          { id: 'confirm_cart', label: 'Confirm Cart', value: 'Confirm Cart' },
          { id: 'edit_cart', label: 'Edit Cart', value: 'Edit Cart' },
          { id: 'add_more_items', label: 'Add Product', value: 'Add Product' },
        ];
  }

  if (intent === 'fulfillment' || (orderState === 'CART_CONFIRMATION' && context?.hasItems !== false)) {
    return isAr
      ? [
          { id: 'delivery_home', label: 'توصيل للمنزل', value: 'توصيل للمنزل' },
          { id: 'pickup_point', label: 'نقطة استلام', value: 'نقطة استلام' },
          { id: 'add_more_items', label: 'إضافة منتج', value: 'إضافة منتج' },
        ]
      : [
          { id: 'delivery_home', label: 'Home Delivery', value: 'Home Delivery' },
          { id: 'pickup_point', label: 'Pickup Point', value: 'Pickup Point' },
          { id: 'add_more_items', label: 'Add Product', value: 'Add Product' },
        ];
  }

  return [];
}
