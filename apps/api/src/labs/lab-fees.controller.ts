import {
  ENDPOINTS,
  type AdminLabFeeDetail,
  type AdminLabFeeList,
  type LabFeeStatement,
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
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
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
import { LabFeesService } from './lab-fees.service';

/** The monthly partner fee of each lab (LB-33), for Doqto finance. */
@ApiTags('platform-lab-fees')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('fees.manage')
@Controller(ENDPOINTS.platform.labFees)
export class PlatformLabFeesController {
  constructor(private readonly fees: LabFeesService) {}

  @Get()
  list(@CurrentPlatformUser() user: PlatformUser): Promise<AdminLabFeeList> {
    return this.fees.adminList(user);
  }

  @Get(':unitId')
  one(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('unitId') unitId: string,
  ): Promise<AdminLabFeeDetail> {
    return this.fees.adminOne(user, unitId);
  }

  @Put(':unitId')
  set(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<AdminLabFeeDetail> {
    return this.fees.set(user, unitId, body);
  }

  @Post(':unitId/months/:month/pay')
  @HttpCode(HttpStatus.OK)
  pay(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('unitId') unitId: string,
    @Param('month') month: string,
    @Body() body: unknown,
  ): Promise<AdminLabFeeDetail> {
    return this.fees.markPaid(user, unitId, month, body);
  }
}

/** The lab's own fee status. Owner only. */
@ApiTags('console-lab')
@Public()
@UseGuards(ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/lab/fee')
export class ConsoleLabFeeController {
  constructor(private readonly fees: LabFeesService) {}

  @Get()
  mine(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
  ): Promise<LabFeeStatement> {
    return this.fees.forLab(u.id, unitId);
  }
}
