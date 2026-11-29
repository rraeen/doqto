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
import { PharmacyCashService } from './pharmacy-cash.service';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';

/** Cash on delivery reconciliation for Doqto admins (PH-101). 404 unless `PHARMACY_ENABLED`. */
@ApiTags('platform-pharmacy-cash')
@Public()
@UseGuards(PharmacyEnabledGuard, PlatformAuthGuard)
@Controller('platform/pharmacy-cash')
export class PharmacyCashController {
  constructor(private readonly cash: PharmacyCashService) {}

  @Get()
  @ApiOkResponse({
    description:
      'PharmacyCashDay: per staff member, orders, collected, deposited, outstanding. Query: date (IST).',
  })
  day(@Query() query: unknown): Promise<PharmacyCashDay> {
    return this.cash.day(query);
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
}
