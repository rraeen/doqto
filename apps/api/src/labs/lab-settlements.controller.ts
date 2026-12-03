import type {
  AdminLabPayoutList,
  AdminLabSettlementDetail,
  AdminLabSettlementList,
  GenerateAllLabSettlementsResult,
  LabCommission,
  LabSettlementDetail,
  LabSettlementList,
  LabSettlementResult,
} from '@doqto/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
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
import { LabSettlementsService } from './lab-settlements.service';

/** Lab statements and payouts for Doqto finance (LB-37). */
@ApiTags('platform-lab-settlements')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('settlements.manage')
@Controller('platform/lab-settlements')
export class PlatformLabSettlementsController {
  constructor(private readonly settlements: LabSettlementsService) {}

  @Get()
  @ApiOkResponse({ description: 'AdminLabSettlementList.' })
  list(@CurrentPlatformUser() user: PlatformUser, @Query() query: unknown): Promise<AdminLabSettlementList> {
    return this.settlements.adminList(query, user);
  }

  // Fixed paths come before `:id`.
  @Get('labs')
  @ApiOkResponse({ description: 'AdminLabPayoutList: balances and commission of each lab.' })
  labs(@CurrentPlatformUser() user: PlatformUser): Promise<AdminLabPayoutList> {
    return this.settlements.adminLabs(user);
  }

  @Get('export')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOkResponse({ description: 'text/csv payout file (default: pending statements).' })
  async export(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const file = await this.settlements.adminCsv(query, user);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${file.filename}"`,
      'Cache-Control': 'private, no-store',
    });
    return file.csv;
  }

  @Post('generate')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'LabSettlementResult for one lab and period.' })
  generate(@CurrentPlatformUser() admin: PlatformUser, @Body() body: unknown): Promise<LabSettlementResult> {
    return this.settlements.generate(admin, body);
  }

  @Post('generate-all')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'GenerateAllLabSettlementsResult.' })
  generateAll(
    @CurrentPlatformUser() admin: PlatformUser,
    @Body() body: unknown,
  ): Promise<GenerateAllLabSettlementsResult> {
    return this.settlements.generateAll(admin, body);
  }

  @Get(':id')
  @ApiOkResponse({ description: 'AdminLabSettlementDetail (with lines).' })
  one(@CurrentPlatformUser() user: PlatformUser, @Param('id') id: string): Promise<AdminLabSettlementDetail> {
    return this.settlements.adminOne(id, user);
  }

  @Post(':id/pay')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Marks the statement paid. The same reference again changes nothing.' })
  pay(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AdminLabSettlementDetail> {
    return this.settlements.markPaid(admin, id, body);
  }
}

/** The commission percent of each lab (LB-37), set by Doqto finance. Audited. */
@ApiTags('platform-lab-settlements')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('fees.manage')
@Controller('platform/lab-commissions')
export class PlatformLabCommissionsController {
  constructor(private readonly settlements: LabSettlementsService) {}

  @Get(':unitId')
  @ApiOkResponse({ description: 'LabCommission: the percent now and its changes.' })
  one(@CurrentPlatformUser() user: PlatformUser, @Param('unitId') unitId: string): Promise<LabCommission> {
    return this.settlements.commission(user, unitId);
  }

  @Put(':unitId')
  @ApiOkResponse({ description: 'LabCommission. Applies to payments made afterwards.' })
  set(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<LabCommission> {
    return this.settlements.setCommission(admin, unitId, body);
  }
}

/** The lab's own statements (LB-37). Owner only, read only. */
@ApiTags('console-lab')
@Public()
@UseGuards(ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/lab/settlements')
export class ConsoleLabSettlementsController {
  constructor(private readonly settlements: LabSettlementsService) {}

  @Get()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOkResponse({ description: 'LabSettlementList with payableNowPaise.' })
  list(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Query() query: unknown,
  ): Promise<LabSettlementList> {
    return this.settlements.labList(u.id, unitId, query);
  }

  @Get(':id')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOkResponse({ description: 'LabSettlementDetail (with lines).' })
  one(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('id') id: string,
  ): Promise<LabSettlementDetail> {
    return this.settlements.labOne(u.id, unitId, id);
  }
}
