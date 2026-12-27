import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { AdminApi, AuditAction, AuditEntity, CurrentUser, CustomerApi, RequirePermissions } from '../../common/decorators';
import { PaginationDto } from '../../common/dto/pagination.dto';
import type { AdminPrincipal, CustomerPrincipal } from '../../common/types/principal';
import { ApiOperation } from '@nestjs/swagger';
import { CustomerAuthService } from '../auth/customer-auth.service';
import { UpdateCustomerEmailDto } from '../auth/dto/auth.dto';
import { CustomersService } from './customers.service';
import {
  AddressDto,
  ChangeCustomerPasswordDto,
  CustomerExportQueryDto,
  CustomerNoteDto,
  CustomerQueryDto,
  CustomerStatusDto,
  UpdateAddressDto,
  UpdateCustomerDto,
  UpdateCustomerQualificationDto,
  UpdateProfileDto,
} from './dto/customer.dto';

@AdminApi('Customers')
@AuditEntity('Customer')
@Controller('admin/customers')
export class AdminCustomersController {
  constructor(private readonly service: CustomersService) {}

  @RequirePermissions('customers:view')
  @Get()
  list(@Query() q: CustomerQueryDto) {
    return this.service.list(q);
  }

  @RequirePermissions('customers:export')
  @AuditAction('EXPORT')
  @Get('export')
  export(@Query() q: CustomerExportQueryDto) {
    return this.service.export(q, q.format ?? 'xlsx');
  }

  @RequirePermissions('customers:view')
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @RequirePermissions('customers:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCustomerDto) {
    return this.service.update(id, dto);
  }

  @RequirePermissions('customers:update')
  @AuditAction('STATUS_CHANGE')
  @Patch(':id/status')
  status(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CustomerStatusDto) {
    return this.service.setStatus(id, dto.status);
  }

  @RequirePermissions('customers:update')
  @AuditAction('STATUS_CHANGE')
  @Patch(':id/qualification')
  @ApiOperation({ summary: 'Approve, reject, suspend, or update customer wholesale qualification status' })
  qualification(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustomerQualificationDto,
    @CurrentUser() user: AdminPrincipal,
  ) {
    return this.service.setQualification(id, dto, user.id);
  }

  @RequirePermissions('customers:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }

  @RequirePermissions('customers:view', 'orders:view')
  @Get(':id/orders')
  orders(@Param('id', ParseUUIDPipe) id: string, @Query() q: PaginationDto) {
    return this.service.orders(id, q.page, q.limit);
  }

  @RequirePermissions('customers:view')
  @Get(':id/notes')
  notes(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.notes(id);
  }

  @RequirePermissions('customers:update')
  @Post(':id/notes')
  addNote(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CustomerNoteDto, @CurrentUser() user: AdminPrincipal) {
    return this.service.addNote(id, dto.body, user.id);
  }
}

@CustomerApi('Profile & addresses')
@Controller('customers')
export class CustomerProfileController {
  constructor(
    private readonly service: CustomersService,
    private readonly auth: CustomerAuthService,
  ) {}

  @Get('profile')
  profile(@CurrentUser() user: CustomerPrincipal) {
    return this.service.profile(user.id);
  }

  @Put('profile')
  updateProfile(@CurrentUser() user: CustomerPrincipal, @Body() dto: UpdateProfileDto) {
    return this.service.updateProfile(user.id, dto);
  }

  @Put('email')
  @ApiOperation({ summary: 'Add, change or remove (email: null) the e-mail address. Requires the current password.' })
  email(@CurrentUser() user: CustomerPrincipal, @Body() dto: UpdateCustomerEmailDto) {
    return this.auth.changeEmail(user.id, dto.email, dto.currentPassword);
  }

  @Put('password')
  password(@CurrentUser() user: CustomerPrincipal, @Body() dto: ChangeCustomerPasswordDto) {
    return this.auth.changePassword(user.id, dto.currentPassword, dto.newPassword);
  }

  @Get('addresses')
  addresses(@CurrentUser() user: CustomerPrincipal) {
    return this.service.addresses(user.id);
  }

  @Post('addresses')
  addAddress(@CurrentUser() user: CustomerPrincipal, @Body() dto: AddressDto) {
    return this.service.addAddress(user.id, dto);
  }

  @Put('addresses/:id')
  updateAddress(@CurrentUser() user: CustomerPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAddressDto) {
    return this.service.updateAddress(user.id, id, dto);
  }

  @Delete('addresses/:id')
  removeAddress(@CurrentUser() user: CustomerPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeAddress(user.id, id);
  }
}
