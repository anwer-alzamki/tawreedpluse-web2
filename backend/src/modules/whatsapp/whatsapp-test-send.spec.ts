import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { AdminPrincipal } from '../../common/types/principal';
import { AdminWhatsAppController } from './whatsapp.controller';
import { WhatsAppService } from './whatsapp.service';

describe('Controlled single-message WhatsApp test-send (temporary)', () => {
  const makeHarness = (canSend = true) => {
    const cacheMap = new Map<string, unknown>();
    const sendText = jest.fn(async () => ({
      externalMessageId: 'wamid.test.123456',
      status: 'SENT' as const,
    }));

    const service = new WhatsAppService(
      {} as never,
      { get: () => ({ enabled: canSend, autoReplyEnabled: false, sandboxMode: false }) } as never,
      { get: jest.fn(async (k: string) => cacheMap.get(k)), set: jest.fn(async (k: string, v: unknown) => { cacheMap.set(k, v); }) } as never,
      {} as never,
      { canSend, sendText } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const controller = new AdminWhatsAppController(service, {} as never);
    return { controller, service, sendText };
  };

  it('rejects non-SUPER_ADMIN users with ForbiddenException', () => {
    const { controller, sendText } = makeHarness(true);
    const nonSuper = {
      type: 'admin',
      id: 'u1',
      email: 'ops@tawreedpluse.ye',
      fullName: 'Ops',
      roles: ['OPERATIONS'],
      permissions: ['whatsapp:view'],
      isSuperAdmin: false,
    } as AdminPrincipal;

    expect(() => controller.sendControlledTest(nonSuper, { recipient: '+967771918046' })).toThrow(ForbiddenException);
    expect(sendText).not.toHaveBeenCalled();
  });

  it('rejects any recipient other than +967771918046', async () => {
    const { controller, sendText } = makeHarness(true);
    const superAdmin = {
      type: 'admin',
      id: 'u0',
      email: 'admin@tawreedpluse.ye',
      fullName: 'Admin',
      roles: ['SUPER_ADMIN'],
      permissions: ['whatsapp:view'],
      isSuperAdmin: true,
    } as AdminPrincipal;

    await expect(controller.sendControlledTest(superAdmin, { recipient: '+967770000000' })).rejects.toThrow(BadRequestException);
    expect(sendText).not.toHaveBeenCalled();
  });

  it('sends exactly one plain-text message to +967771918046 and blocks duplicate execution', async () => {
    const { controller, sendText } = makeHarness(true);
    const superAdmin = {
      type: 'admin',
      id: 'u0',
      email: 'admin@tawreedpluse.ye',
      fullName: 'Admin',
      roles: ['SUPER_ADMIN'],
      permissions: ['whatsapp:view'],
      isSuperAdmin: true,
    } as AdminPrincipal;

    const res = await controller.sendControlledTest(superAdmin, { recipient: '+967771918046' });
    expect(res).toEqual({
      accepted: true,
      status: 'SENT',
      externalMessageId: 'wamid.test.123456',
      errorCode: null,
      errorMessage: null,
      recipient: '+967771918046',
    });
    expect(sendText).toHaveBeenCalledTimes(1);
    expect(sendText).toHaveBeenCalledWith(
      '+967771918046',
      'مرحباً! هذه رسالة اختبار من توريد بلس للتأكد من نجاح الربط مع WhatsApp. لا يلزمك الرد على هذه الرسالة.',
    );

    await expect(controller.sendControlledTest(superAdmin, { recipient: '+967771918046' })).rejects.toThrow(ConflictException);
    expect(sendText).toHaveBeenCalledTimes(1);
  });
});
