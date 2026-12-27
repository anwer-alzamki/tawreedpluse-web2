import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { AdminApi, ApiLang, AuditEntity, CustomerApi, Public, ReqLang, RequirePermissions, type Lang } from '../../common/decorators';
import { PaginationDto, ReorderDto } from '../../common/dto/pagination.dto';
import { ContentService } from './content.service';
import {
  BannerQueryDto,
  CreateBannerDto,
  CreateCampaignDto,
  CreateFaqDto,
  CreateHomeSectionDto,
  PublicBannerQueryDto,
  UpdateBannerDto,
  UpdateCampaignDto,
  UpdateFaqDto,
  UpdateHomeSectionDto,
  UpdateSettingDto,
} from './dto/content.dto';
import { SettingsService } from './settings.service';

@AdminApi('Content · Banners')
@AuditEntity('Banner')
@Controller('admin/banners')
export class AdminBannersController {
  constructor(private readonly service: ContentService) {}

  @RequirePermissions('content:view')
  @Get()
  list(@Query() q: BannerQueryDto) {
    return this.service.banners(q);
  }

  @RequirePermissions('content:create')
  @Post()
  create(@Body() dto: CreateBannerDto) {
    return this.service.createBanner(dto);
  }

  @RequirePermissions('content:update')
  @Put('reorder')
  reorder(@Body() dto: ReorderDto) {
    return this.service.reorderBanners(dto.ids);
  }

  @RequirePermissions('content:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBannerDto) {
    return this.service.updateBanner(id, dto);
  }

  @RequirePermissions('content:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeBanner(id);
  }
}

@AdminApi('Content · Home sections')
@AuditEntity('HomeSection')
@Controller('admin/home-sections')
export class AdminHomeSectionsController {
  constructor(private readonly service: ContentService) {}

  @RequirePermissions('content:view')
  @Get()
  list(@Query() q: PaginationDto) {
    return this.service.homeSections(q);
  }

  @RequirePermissions('content:create')
  @Post()
  create(@Body() dto: CreateHomeSectionDto) {
    return this.service.createHomeSection(dto);
  }

  @RequirePermissions('content:update')
  @Put('reorder')
  reorder(@Body() dto: ReorderDto) {
    return this.service.reorderHomeSections(dto.ids);
  }

  @RequirePermissions('content:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateHomeSectionDto) {
    return this.service.updateHomeSection(id, dto);
  }

  @RequirePermissions('content:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeHomeSection(id);
  }
}

@AdminApi('Content · FAQ')
@AuditEntity('Faq')
@Controller('admin/faqs')
export class AdminFaqsController {
  constructor(private readonly service: ContentService) {}

  @RequirePermissions('content:view')
  @Get()
  list(@Query() q: PaginationDto) {
    return this.service.faqs(q);
  }

  @RequirePermissions('content:create')
  @Post()
  create(@Body() dto: CreateFaqDto) {
    return this.service.createFaq(dto);
  }

  @RequirePermissions('content:update')
  @Put('reorder')
  reorder(@Body() dto: ReorderDto) {
    return this.service.reorderFaqs(dto.ids);
  }

  @RequirePermissions('content:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFaqDto) {
    return this.service.updateFaq(id, dto);
  }

  @RequirePermissions('content:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeFaq(id);
  }
}

@AdminApi('Content · Campaigns')
@AuditEntity('Campaign')
@Controller('admin/campaigns')
export class AdminCampaignsController {
  constructor(private readonly service: ContentService) {}

  @RequirePermissions('content:view')
  @Get()
  list(@Query() q: PaginationDto) {
    return this.service.campaigns(q);
  }

  @RequirePermissions('content:create')
  @Post()
  create(@Body() dto: CreateCampaignDto) {
    return this.service.createCampaign(dto);
  }

  @RequirePermissions('content:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCampaignDto) {
    return this.service.updateCampaign(id, dto);
  }

  @RequirePermissions('content:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeCampaign(id);
  }

  @RequirePermissions('content:update', 'notifications:create')
  @Post(':id/send')
  @HttpCode(200)
  send(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.sendCampaign(id);
  }
}

@AdminApi('Settings')
@AuditEntity('AppSetting')
@Controller('admin/settings')
export class AdminSettingsController {
  constructor(
    private readonly service: ContentService,
    private readonly settings: SettingsService,
  ) {}

  @RequirePermissions('settings:view')
  @Get()
  list() {
    return this.settings.all();
  }

  @RequirePermissions('settings:view')
  @Get(':key')
  get(@Param('key') key: string) {
    return this.settings.get(key.toUpperCase());
  }

  @RequirePermissions('settings:update')
  @Put(':key')
  update(@Param('key') key: string, @Body() dto: UpdateSettingDto) {
    return this.service.updateSetting(key.toUpperCase(), dto.value, dto.isPublic);
  }
}

@CustomerApi('App content')
@ApiLang()
@Controller('app')
export class AppContentController {
  constructor(private readonly service: ContentService) {}

  @Public()
  @Get('home')
  home(@ReqLang() lang: Lang) {
    return this.service.home(lang);
  }

  @Public()
  @Get('banners')
  banners(@ReqLang() lang: Lang, @Query() q: PublicBannerQueryDto) {
    return this.service.publicBanners(lang, q.placement);
  }

  @Public()
  @Get('settings')
  settings() {
    return this.service.publicSettings();
  }

  @Public()
  @Get('faqs')
  faqs(@ReqLang() lang: Lang) {
    return this.service.publicFaqs(lang);
  }

  @Public()
  @Get('pages/:key')
  page(@Param('key') key: string, @ReqLang() lang: Lang) {
    return this.service.publicPage(key.toUpperCase().replace(/-/g, '_'), lang);
  }
}
