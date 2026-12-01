import type { PharmacyCashDay } from '@doqto/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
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
import { PharmacyCashService } from './pharmacy-cash.service';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';

/** Cash on delivery reconciliation for Doqto admins (PH-101). 404 unless `PHARMACY_ENABLED`. */
@ApiTags('platform-pharmacy-cash')
@Public()
@UseGuards(PharmacyEnabledGuard, PlatformAuthGuard)
@RequirePlatformPermission('cash.manage')
@Controller('platform/pharmacy-cash')
export class PharmacyCashController {
  constructor(private readonly cash: PharmacyCashService) {}

  @Get()
  @ApiOkResponse({
    description:
      'PharmacyCashDay: per staff member, orders, collected, deposited, outstanding. Query: date (IST).',
  })
  day(@CurrentPlatformUser() user: PlatformUser, @Query() query: unknown): Promise<PharmacyCashDay> {
    return this.cash.day(query, user);
  }

  @Post('deposits')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyCashDay after the deposit. Body RecordPharmacyCashDepositRequest; audit-logged.',
  })
  deposit(
    @CurrentPlatformUser() admin: PlatformUser,
    @Body() body: unknown,
  ): Promise<PharmacyCashDay> {
    return this.cash.recordDeposit(admin, body);
  }

  @Post('close')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyCashDay after the day is closed. A difference needs a note of at least 5 characters.',
  })
  close(@CurrentPlatformUser() admin: PlatformUser, @Body() body: unknown): Promise<PharmacyCashDay> {
    return this.cash.close(admin, body);
  }
}
