import { firstValueFrom } from 'rxjs';
import { NotificationsService } from '../notifications/notifications.service';
import { deriveSmartActions } from './storefront-actions';

describe('deriveSmartActions & NotificationsService live stream', () => {
  it('derives smart contextual actions for every checkout state and returns empty when cart has no items', () => {
    expect(deriveSmartActions('CART_CONFIRMATION', 'fulfillment', 'ar', { hasItems: true }).map((a) => a.id)).toEqual([
      'delivery_home',
      'pickup_point',
      'add_more_items',
    ]);
    expect(deriveSmartActions('CART_CONFIRMATION', 'cart_confirmation', 'ar', { hasItems: true }).map((a) => a.id)).toEqual([
      'confirm_cart',
      'edit_cart',
      'add_more_items',
    ]);
    expect(deriveSmartActions('AWAITING_PAYMENT_METHOD', 'payment', 'ar', { hasItems: true }).map((a) => a.id)).toEqual([
      'PAY_COD',
      'PAY_KURAIMI',
      'PAY_BANK_TRANSFER',
    ]);
    expect(deriveSmartActions('AWAITING_CONFIRMATION', 'awaiting_confirmation', 'ar', { hasItems: true }).map((a) => a.id)).toEqual([
      'confirm_order',
      'edit_address',
      'change_payment',
    ]);
    expect(deriveSmartActions('IDLE', 'post_order', 'ar', { hasCreatedOrder: true }).map((a) => a.id)).toEqual([
      'check_my_order',
      'browse_offers',
    ]);
    expect(deriveSmartActions('AWAITING_CONFIRMATION', 'awaiting_confirmation', 'ar', { hasItems: false })).toEqual([]);
  });

  it('emits live admin notification event when notifyAdmins persists a NEW_ORDER row', async () => {
    const prismaMock = {
      notification: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'notif-1',
          ...data,
        })),
      },
    };
    const queueMock = { register: jest.fn(), add: jest.fn() };
    const pushMock = {};
    const svc = new NotificationsService(prismaMock as never, queueMock as never, pushMock as never);

    const nextEventPromise = firstValueFrom(svc.adminStream());
    const created = await svc.notifyAdmins({
      type: 'NEW_ORDER',
      titleEn: 'New order TWD-270102-12345',
      titleAr: 'طلب جديد TWD-270102-12345',
      bodyEn: '1 item(s), total 8025.00 YER.',
      bodyAr: '1 منتج، الإجمالي 8025.00 YER.',
      data: { orderId: 'ord-1', orderNumber: 'TWD-270102-12345' },
    });

    expect(created.id).toBe('notif-1');
    const emitted = await nextEventPromise;
    expect(emitted.data).toMatchObject({
      id: 'notif-1',
      type: 'NEW_ORDER',
      data: { orderId: 'ord-1', orderNumber: 'TWD-270102-12345' },
    });
  });
});
