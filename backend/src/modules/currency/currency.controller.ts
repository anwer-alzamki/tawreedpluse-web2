import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { Currency } from '@prisma/client';
import { AdminApi, AuditEntity, CurrentUser, RequirePermissions } from '../../common/decorators';
import type { AdminPrincipal } from '../../common/types/principal';
import { ExchangeRateHistoryQueryDto, SetExchangeRateDto } from './currency.dto';
import { ExchangeRateService } from './exchange-rate.service';

/** Admin currency settings. There is deliberately no customer endpoint: customers only ever receive YER prices. */
@AdminApi('Currency')
@AuditEntity('ExchangeRate')
@Controller('admin/currency')
export class CurrencyController {
  constructor(private readonly rates: ExchangeRateService) {}

  // products:view (not currency:view) so product editors can preview SAR → YER conversions.
  @RequirePermissions('products:view')
  @Get()
  @ApiOperation({ summary: 'Base currency, supported currencies and the current exchange rate(s)' })
  overview() {
    return this.rates.overview();
  }

  @RequirePermissions('currency:view')
  @Get('rates')
  @ApiOperation({ summary: 'Exchange-rate history (newest first): rate, previous rate, who changed it and when' })
  history(@Query() q: ExchangeRateHistoryQueryDto) {
    return this.rates.history(q.currency ?? Currency.SAR, q.limit);
  }

  @RequirePermissions('currency:update')
  @Put('rate')
  @ApiOperation({
    summary: 'Set the SAR→YER rate',
    description:
      'Records the new rate and, in the same transaction, recalculates the YER prices of every SAR-priced product and variant. ' +
      'YER-priced products, orders, payments and order price snapshots are never changed.',
  })
  setRate(@Body() dto: SetExchangeRateDto, @CurrentUser() user: AdminPrincipal) {
    return this.rates.setRate(dto.currency ?? Currency.SAR, dto.rate, user.id, dto.note);
  }
}
