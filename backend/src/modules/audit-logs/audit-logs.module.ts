import { Controller, Get, Module, Query } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { AdminApi, RequirePermissions } from '../../common/decorators';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { pageArgs, paginated } from '../../common/utils/pagination';
import { PrismaService } from '../../database/prisma.service';

class AuditQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) entityType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) entityId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) action?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() userId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() to?: string;
}

@AdminApi('Audit Logs')
@Controller('admin/audit-logs')
class AuditLogsController {
  constructor(private readonly prisma: PrismaService) {}

  @RequirePermissions('audit:view')
  @Get()
  async list(@Query() q: AuditQueryDto) {
    const where: Prisma.AuditLogWhereInput = {
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.entityId ? { entityId: q.entityId } : {}),
      ...(q.action ? { action: q.action } : {}),
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.from || q.to
        ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } }
        : {}),
      ...(q.search
        ? { OR: [{ userEmail: { contains: q.search, mode: 'insensitive' } }, { path: { contains: q.search, mode: 'insensitive' } }] }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: { user: { select: { id: true, fullName: true, email: true } } },
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return paginated(items, total, q.page, q.limit);
  }

  @RequirePermissions('audit:view')
  @Get('entity-types')
  async entityTypes() {
    const rows = await this.prisma.auditLog.findMany({ distinct: ['entityType'], select: { entityType: true } });
    return rows.map((r) => r.entityType).sort();
  }
}

@Module({ controllers: [AuditLogsController] })
export class AuditLogsModule {}
