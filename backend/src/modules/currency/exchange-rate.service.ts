import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Currency, Prisma } from '@prisma/client';
import { CacheKeys } from '../../common/cache/cache-keys';
import { CacheService } from '../../common/cache/cache.service';
import { PrismaService } from '../../database/prisma.service';
import {
  BASE_CURRENCY,
  EXCHANGE_RATE_LOCK_KEY,
  FOREIGN_CURRENCIES,
  SUPPORTED_CURRENCIES,
  formatRate,
  isForeign,
  parseRate,
  recalculateForeignPrices,
} from './currency';

type Client = PrismaService | Prisma.TransactionClient;

const RATE_SELECT = {
  id: true,
  currency: true,
  rate: true,
  previousRate: true,
  productsRecalculated: true,
  note: true,
  createdAt: true,
  changedBy: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.ExchangeRateSelect;

type RateRow = Prisma.ExchangeRateGetPayload<{ select: typeof RATE_SELECT }>;

/**
 * Exchange rates to the base currency (YER).
 *
 * Recalculation is immediate and transactional: changing a rate inserts the history row and
 * recalculates the YER prices of every product priced in that currency in ONE database transaction
 * (set-based UPDATEs — suitable for the current catalogue size; no background job). Writers of SAR
 * prices (product create/update, variants, stock-receipt costing, checkout) take a shared advisory
 * lock and read the rate inside their transaction; a rate change takes the exclusive lock, so the two
 * can never interleave and leave a price converted with a stale rate. Orders store their own YER
 * snapshot and are never recalculated.
 */
@Injectable()
export class ExchangeRateService {
  private readonly logger = new Logger(ExchangeRateService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  private assertForeign(currency: Currency) {
    if (!SUPPORTED_CURRENCIES.includes(currency) || !isForeign(currency)) {
      throw new BadRequestException(`Exchange rates exist only for ${FOREIGN_CURRENCIES.join(', ')} (base currency is ${BASE_CURRENCY})`);
    }
  }

  private latest(client: Client, currency: Currency) {
    return client.exchangeRate.findFirst({ where: { currency }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: RATE_SELECT });
  }

  /** Current rate (null when none has been set yet). Reads the database: never cached, never stale. */
  async currentRate(currency: Currency = Currency.SAR, client: Client = this.prisma): Promise<Prisma.Decimal | null> {
    return (await this.latest(client, currency))?.rate ?? null;
  }

  /**
   * For transactions that write or snapshot SAR-derived prices: takes the shared rate lock (waits for
   * an in-flight rate change to commit) and returns the current rate.
   */
  async lockedRate(tx: Prisma.TransactionClient, currency: Currency = Currency.SAR): Promise<Prisma.Decimal | null> {
    await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock_shared(${EXCHANGE_RATE_LOCK_KEY})`);
    return this.currentRate(currency, tx);
  }

  /** Dashboard summary: base currency, supported currencies and the current rate of each foreign currency. */
  async overview() {
    const rates = await Promise.all(FOREIGN_CURRENCIES.map(async (c) => ({ currency: c, row: await this.latest(this.prisma, c) })));
    return {
      baseCurrency: BASE_CURRENCY,
      currencies: SUPPORTED_CURRENCIES,
      rates: rates.map(({ currency, row }) => ({
        currency,
        rate: formatRate(row?.rate),
        updatedAt: row?.createdAt ?? null,
        updatedBy: row?.changedBy ?? null,
      })),
    };
  }

  async history(currency: Currency = Currency.SAR, limit = 50) {
    this.assertForeign(currency);
    const rows = await this.prisma.exchangeRate.findMany({
      where: { currency },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(Math.max(limit, 1), 200),
      select: RATE_SELECT,
    });
    return rows.map((r) => this.shape(r));
  }

  /**
   * Sets a new rate and recalculates the YER prices of products priced in `currency`, atomically.
   * YER products, orders, payments and order snapshots are not touched.
   */
  async setRate(currency: Currency, rateInput: unknown, userId: string | null, note?: string | null) {
    this.assertForeign(currency);
    const rate = parseRate(rateInput);
    const row = await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${EXCHANGE_RATE_LOCK_KEY})`);
        const previous = await this.latest(tx, currency);
        const { products } = await recalculateForeignPrices(tx, currency, rate);
        return tx.exchangeRate.create({
          data: {
            currency,
            rate,
            previousRate: previous?.rate ?? null,
            productsRecalculated: products,
            note: note?.trim() || null,
            changedById: userId,
            // Stamped after the lock is held: CURRENT_TIMESTAMP is the transaction start, which could
            // order two serialised changes the wrong way round.
            createdAt: new Date(),
          },
          select: RATE_SELECT,
        });
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    // Cached product cards / home sections carry YER prices.
    await Promise.all([this.cache.delByPrefix(CacheKeys.catalog), this.cache.delByPrefix(CacheKeys.content)]);
    this.logger.log(`${currency}→${BASE_CURRENCY} rate set to ${formatRate(rate)}; ${row.productsRecalculated} product(s) recalculated`);
    return this.shape(row);
  }

  shape(r: RateRow) {
    return {
      id: r.id,
      currency: r.currency,
      baseCurrency: BASE_CURRENCY,
      rate: formatRate(r.rate),
      previousRate: formatRate(r.previousRate),
      productsRecalculated: r.productsRecalculated,
      note: r.note,
      changedBy: r.changedBy,
      createdAt: r.createdAt,
    };
  }
}
