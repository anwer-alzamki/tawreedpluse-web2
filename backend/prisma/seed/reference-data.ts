import { PrismaClient } from '@prisma/client';
import { DEFAULT_DELIVERY_METHODS } from '../../src/modules/delivery/delivery.constants';
import { DEFAULT_EXPENSE_CATEGORIES } from '../../src/modules/expenses/expense-categories';
import { STARTER_PAYMENT_METHODS } from '../../src/modules/payment-methods/payment-methods.constants';

/**
 * Reference data the dashboard needs on a fresh database. Idempotent:
 * existing rows are left untouched so admin edits are never overwritten.
 */
export async function seedReferenceData(prisma: PrismaClient) {
  let created = 0;
  for (const c of DEFAULT_EXPENSE_CATEGORIES) {
    const exists = await prisma.expenseCategory.findUnique({ where: { code: c.code } });
    if (!exists) {
      await prisma.expenseCategory.create({ data: c });
      created++;
    }
  }
  console.log(`✔ Expense categories: ${DEFAULT_EXPENSE_CATEGORIES.length} defined, ${created} created`);

  let deliveryCreated = 0;
  const storeSetting = await prisma.appSetting.findUnique({ where: { key: 'STORE' } });
  const rawDefaultFee = (storeSetting?.value as { defaultShippingFee?: unknown } | undefined)?.defaultShippingFee;
  const homeFee = typeof rawDefaultFee === 'string' || typeof rawDefaultFee === 'number' ? String(rawDefaultFee) : '25.00';

  for (const d of DEFAULT_DELIVERY_METHODS) {
    const exists = await prisma.deliverySettings.findUnique({ where: { method: d.method } });
    if (!exists) {
      const fee = d.method === 'HOME_DELIVERY' && /^\d{1,10}(\.\d{1,2})?$/.test(homeFee.trim()) ? homeFee.trim() : d.fee;
      await prisma.deliverySettings.create({ data: { ...d, fee } });
      deliveryCreated++;
    }
  }
  console.log(`✔ Delivery methods: ${DEFAULT_DELIVERY_METHODS.length} defined, ${deliveryCreated} created`);

  let paymentCreated = 0;
  for (const pm of STARTER_PAYMENT_METHODS) {
    const exists = await prisma.paymentMethodConfig.findUnique({ where: { code: pm.code } });
    if (!exists) {
      await prisma.paymentMethodConfig.create({ data: pm });
      paymentCreated++;
    }
  }
  console.log(`✔ Payment methods: ${STARTER_PAYMENT_METHODS.length} starter defined, ${paymentCreated} created`);
}
