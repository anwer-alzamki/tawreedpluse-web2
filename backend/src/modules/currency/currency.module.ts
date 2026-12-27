import { Global, Module } from '@nestjs/common';
import { CurrencyController } from './currency.controller';
import { ExchangeRateService } from './exchange-rate.service';

/** Global: products, inventory and orders read the exchange rate inside their own transactions. */
@Global()
@Module({ controllers: [CurrencyController], providers: [ExchangeRateService], exports: [ExchangeRateService] })
export class CurrencyModule {}
