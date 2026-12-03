import {
  ENDPOINTS,
  type LabBookingProblems,
  type LabProblem,
  type LabProblemList,
  type LabProblemPage,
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
import { LabProblemsService } from './lab-problems.service';

/** The patient reports a problem on their own booking (LB-22). */
@ApiTags('labs')
@ApiBearerAuth()
@Controller('me/lab-bookings/:id/problems')
export class MyLabProblemsController {
  constructor(private readonly problems: LabProblemsService) {}

  @Get()
  @ApiOkResponse({ description: 'LabBookingProblems.' })
  list(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<LabBookingProblems> {
    return this.problems.forPatient(user.id, id);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOkResponse({
    description:
      'LabBookingProblems. Body ReportLabProblemRequest. 409 when the booking is not completed or expired, after 7 days, or the same reason is already open.',
  })
  report(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<LabBookingProblems> {
    return this.problems.report(user.id, id, body);
  }
}

/** The lab sees what was reported on its bookings and how it ended (needs `bookings`). */
@ApiTags('console-lab')
@Public()
@UseGuards(ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/lab/problems')
export class ConsoleLabProblemsController {
  constructor(private readonly problems: LabProblemsService) {}

  @Get()
  @ApiOkResponse({ description: 'LabProblemList.' })
  list(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
  ): Promise<LabProblemList> {
    return this.problems.forLab(u.id, unitId);
  }
}

/** Doqto support works the reports, in the caller's zones (LB-22). */
@ApiTags('platform-lab-problems')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('disputes.resolve')
@Controller()
export class LabAdminProblemsController {
  constructor(private readonly problems: LabProblemsService) {}

  @Get(ENDPOINTS.platform.labProblems)
  @ApiOkResponse({ description: 'LabProblemPage. Query: status, cursor, limit.' })
  list(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: unknown,
  ): Promise<LabProblemPage> {
    return this.problems.list(query, user);
  }

  @Get(ENDPOINTS.platform.labProblem(':id'))
  @ApiOkResponse({ description: 'LabProblem.' })
  one(@CurrentPlatformUser() user: PlatformUser, @Param('id') id: string): Promise<LabProblem> {
    return this.problems.one(id, user);
  }

  @Post(ENDPOINTS.platform.labProblemResolve(':id'))
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: 'LabProblem, closed. Body ResolveLabProblemRequest; no refund; audit-logged.',
  })
  resolve(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<LabProblem> {
    return this.problems.resolve(admin, id, body);
  }
}
