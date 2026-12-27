import { Global, Module } from '@nestjs/common';
import { InventoryAdminService } from './inventory-admin.service';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';

@Global()
@Module({
  controllers: [InventoryController],
  providers: [InventoryService, InventoryAdminService],
  exports: [InventoryService, InventoryAdminService],
})
export class InventoryModule {}
