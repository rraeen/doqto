import type {
  PharmacyDispute,
  PharmacyDisputePage,
  PharmacyOrder,
  PharmacyShopOrder,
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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Public } from '../auth/decorators';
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
import { PharmacyDisputesService } from './pharmacy-disputes.service';
import { PharmacyPartialFillService } from './pharmacy-partial-fill.service';

const LIMIT = { default: { limit: 30, ttl: 60_000 } };

/** The patient's side of partial fill and problem reports (PH-51). Always the caller's own order. */
@ApiTags('pharmacy-orders')
@ApiBearerAuth()
@UseGuards(PharmacyEnabledGuard)
@Controller('me/pharmacy-orders/:id')
export class PharmacyOrderCasesController {
  constructor(
    private readonly partialFill: PharmacyPartialFillService,
    private readonly disputes: PharmacyDisputesService,
  ) {}

  @Post('partial-fill/accept')
  @HttpCode(HttpStatus.OK)
  @Throttle(LIMIT)
  @ApiOkResponse({
    description:
      'PharmacyOrder with the unavailable items taken off and the difference refunded. 409 when nothing is waiting.',
  })
  accept(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<PharmacyOrder> {
    return this.partialFill.accept(user.id, id);
  }

  @Post('partial-fill/decline')
  @HttpCode(HttpStatus.OK)
  @Throttle(LIMIT)
  @ApiOkResponse({
    description: 'PharmacyOrder, cancelled and refunded in full. 409 when nothing is waiting.',
  })
  decline(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<PharmacyOrder> {
    return this.partialFill.decline(user.id, id);
  }

  @Post('report-problem')
  @HttpCode(HttpStatus.OK)
  @Throttle(LIMIT)
  @ApiOkResponse({
    description:
      'PharmacyOrder with its dispute. Body ReportPharmacyProblemRequest. 409 when not delivered, after the 48-hour window, or the same problem is already open.',
  })
  report(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PharmacyOrder> {
    return this.disputes.report(user.id, id, body);
  }
}

/** The shop marks an item of an accepted order unavailable (needs `orders`). */
@ApiTags('console-pharmacy')
@Public()
@UseGuards(PharmacyEnabledGuard, ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/pharmacy/orders/:orderId/unavailable')
export class PharmacyShopPartialFillController {
  constructor(private readonly partialFill: PharmacyPartialFillService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyShopOrder waiting for the patient. Body MarkPharmacyItemUnavailableRequest. 409 when not accepted, already marked, or it would remove every item.',
  })
  mark(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('orderId') orderId: string,
    @Body() body: unknown,
  ): Promise<PharmacyShopOrder> {
    return this.partialFill.markUnavailable(u.id, unitId, orderId, body);
  }
}

/** Doqto support works the disputes (admin role only). */
@ApiTags('platform-pharmacy-disputes')
@Public()
@UseGuards(PharmacyEnabledGuard, PlatformAuthGuard)
@RequirePlatformPermission('disputes.resolve')
@Controller('platform/pharmacy-disputes')
export class PharmacyAdminDisputesController {
  constructor(private readonly disputes: PharmacyDisputesService) {}

  @Get()
  @ApiOkResponse({ description: 'PharmacyDisputePage. Query: status, cursor, limit.' })
  list(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: unknown,
  ): Promise<PharmacyDisputePage> {
    return this.disputes.list(query, user);
  }

  @Get(':id')
  @ApiOkResponse({ description: 'PharmacyDispute.' })
  one(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
  ): Promise<PharmacyDispute> {
    return this.disputes.one(id, user);
  }

  @Post(':id/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyDispute, closed. Body ResolvePharmacyDisputeRequest; a refund goes through the order refund service; audit-logged.',
  })
  resolve(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PharmacyDispute> {
    return this.disputes.resolve(admin, id, body);
  }
}
