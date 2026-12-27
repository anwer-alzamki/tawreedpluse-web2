import { Prisma } from '@prisma/client';

/**
 * Every Decimal column in the schema is a 2-dp monetary amount. Serialise them
 * consistently as fixed 2-dp strings ("1190.00") so Flutter/JS clients never
 * receive floats or trimmed values.
 */
(Prisma.Decimal.prototype as unknown as { toJSON: () => string }).toJSON = function toJSON(this: Prisma.Decimal) {
  return this.toFixed(2);
};
