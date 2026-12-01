import type { Zone, ZoneList } from '@doqto/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { ZonesService } from './zones.service';

/** The Doqto team manages service zones (admin role). */
@ApiTags('platform-zones')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('zones.manage')
@Controller('platform/zones')
export class ZonesController {
  constructor(private readonly zones: ZonesService) {}

  @Get()
  list(): Promise<ZoneList> {
    return this.zones.list();
  }

  @Get('unassigned')
  unassigned() {
    return this.zones.unassigned();
  }

  @Put('shops/:unitId')
  assignShop(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ) {
    return this.zones.assignShop(admin, unitId, body);
  }

  @Post()
  create(@CurrentPlatformUser() admin: PlatformUser, @Body() body: unknown): Promise<Zone> {
    return this.zones.create(admin, body);
  }

  @Put(':id')
  update(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<Zone> {
    return this.zones.update(admin, id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  remove(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('id') id: string,
  ): Promise<{ deleted: true }> {
    return this.zones.remove(admin, id);
  }
}
