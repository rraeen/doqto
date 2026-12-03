import { ENDPOINTS, type LabNumbers } from '@doqto/shared';
import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { LabNumbersService } from './lab-numbers.service';

/** Lab numbers for the analyst (LB-24). Counts and minutes only. */
@ApiTags('platform-reports')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('reports.totals')
@Controller(ENDPOINTS.platform.reportsLabs)
export class LabNumbersController {
  constructor(private readonly numbers: LabNumbersService) {}

  @Get()
  @ApiOkResponse({
    description:
      "LabNumbers. One row per lab in the caller's zones and one per zone: bookings, average minutes to answer, expired count and share. No patient names, phones or test names.",
  })
  read(@CurrentPlatformUser() user: PlatformUser): Promise<LabNumbers> {
    return this.numbers.read(user);
  }
}
