import { Module } from '@nestjs/common';
import { AdminCustomersController, CustomerProfileController } from './customers.controller';
import { CustomersService } from './customers.service';

@Module({ controllers: [AdminCustomersController, CustomerProfileController], providers: [CustomersService], exports: [CustomersService] })
export class CustomersModule {}
