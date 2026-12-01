import type {
  AdminPharmacySettlementDetail,
  AdminPharmacySettlementList,
  GenerateAllPharmacySettlementsResult,
  PharmacySettlementDetail,
  PharmacySettlementList,
  PharmacySettlementResult,
} from '@doqto/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../auth/decorators';
import {
  ConsoleAuthGuard,
  CurrentConsoleUser,
  type ConsoleUser,
} from '../console-auth/console-auth.guard';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';
import { PharmacySettlementsService } from './pharmacy-settlements.service';

function sendCsv(res: Response, file: { csv: string; filename: string }): string {
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${file.filename}"`,
    'Cache-Control': 'private, no-store',
  });
  return file.csv;
}

/** Doqto's settlement statements (PH-62). Admin role only; 404 unless `PHARMACY_ENABLED`. */
@ApiTags('platform-pharmacy-settlements')
@Public()
@UseGuards(PharmacyEnabledGuard, PlatformAuthGuard)
@RequirePlatformPermission('settlements.manage')
@Controller('platform/pharmacy-settlements')
export class PharmacyAdminSettlementsController {
  constructor(private readonly settlements: PharmacySettlementsService) {}

  @Get()
  @ApiOkResponse({ description: 'AdminPharmacySettlementList.' })
  list(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: unknown,
  ): Promise<AdminPharmacySettlementList> {
    return this.settlements.adminList(query, user);
  }

  // Fixed paths come before `:id`.
  @Get('export')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOkResponse({ description: 'text/csv payout file (default: pending statements).' })
  async export(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    return sendCsv(res, await this.settlements.adminCsv(query, user));
  }

  @Post('generate')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'PharmacySettlementResult for one shop and period.' })
  generate(
    @CurrentPlatformUser() admin: PlatformUser,
    @Body() body: unknown,
  ): Promise<PharmacySettlementResult> {
    return this.settlements.generate(admin, body);
  }

  @Post('generate-all')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'GenerateAllPharmacySettlementsResult.' })
  generateAll(
    @CurrentPlatformUser() admin: PlatformUser,
    @Body() body: unknown,
  ): Promise<GenerateAllPharmacySettlementsResult> {
    return this.settlements.generateAll(admin, body);
  }

  @Get(':id')
  @ApiOkResponse({ description: 'AdminPharmacySettlementDetail (with lines).' })
  one(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
  ): Promise<AdminPharmacySettlementDetail> {
    return this.settlements.adminOne(id, user);
  }

  @Post(':id/pay')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'Marks the statement paid. The same reference again changes nothing; 409 for another.',
  })
  pay(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AdminPharmacySettlementDetail> {
    return this.settlements.markPaid(admin, id, body);
  }
}

/** The shop's own statements (PH-62). Owner only (403 for managers, staff and non-members). */
@ApiTags('console-pharmacy')
@Public()
@UseGuards(PharmacyEnabledGuard, ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/pharmacy/settlements')
export class PharmacyShopSettlementsController {
  constructor(private readonly settlements: PharmacySettlementsService) {}

  @Get()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOkResponse({ description: 'PharmacySettlementList with payableNowPaise.' })
  list(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Query() query: unknown,
  ): Promise<PharmacySettlementList> {
    return this.settlements.shopList(u.id, unitId, query);
  }

  @Get(':id')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOkResponse({ description: 'PharmacySettlementDetail (with lines).' })
  one(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('id') id: string,
  ): Promise<PharmacySettlementDetail> {
    return this.settlements.shopOne(u.id, unitId, id);
  }

  @Get(':id/export')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOkResponse({ description: 'text/csv of the statement lines.' })
  async export(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    return sendCsv(res, await this.settlements.shopCsv(u.id, unitId, id));
  }
}
