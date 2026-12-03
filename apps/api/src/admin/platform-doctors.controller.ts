import { ENDPOINTS, type PlatformDoctor, type PlatformDoctorList } from '@doqto/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { PlatformDoctorsService } from './platform-doctors.service';

/** The Doqto team's doctors list and detail (AD-01): console token plus a team permission. */
@ApiTags('platform-doctors')
@Public()
@UseGuards(PlatformAuthGuard)
@Controller(ENDPOINTS.platform.doctorListings)
export class PlatformDoctorsController {
  constructor(private readonly doctors: PlatformDoctorsService) {}

  @Get()
  @RequirePlatformPermission('providers.read')
  @ApiOkResponse({ description: 'PlatformDoctorList. Query ?q=&status=&cursor=&limit=.' })
  list(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: Record<string, unknown>,
  ): Promise<PlatformDoctorList> {
    return this.doctors.list(user, query);
  }

  @Get(':id')
  @RequirePlatformPermission('providers.read')
  @ApiOkResponse({ description: 'PlatformDoctor' })
  one(@CurrentPlatformUser() user: PlatformUser, @Param('id') id: string): Promise<PlatformDoctor> {
    return this.doctors.one(user, id);
  }

  @Post(':id/suspend')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('providers.suspend')
  @ApiOkResponse({ description: 'PlatformDoctor. Body ProviderModerationRequest.' })
  suspend(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PlatformDoctor> {
    return this.doctors.suspend(user, id, body);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('providers.suspend')
  @ApiOkResponse({ description: 'PlatformDoctor. Body ProviderModerationRequest.' })
  restore(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PlatformDoctor> {
    return this.doctors.restore(user, id, body);
  }
}
