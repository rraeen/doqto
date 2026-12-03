import { ENDPOINTS } from '@doqto/shared';
import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { NotificationMonitorService } from './notification-monitor.service';

/** The Doqto team's view of outgoing messages (AD-05). */
@ApiTags('platform-notifications')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('settings.manage')
@Controller()
export class PlatformNotificationsController {
  constructor(private readonly monitor: NotificationMonitorService) {}

  @Get(ENDPOINTS.platform.notificationsSummary)
  summary() {
    return this.monitor.summary();
  }

  @Get(ENDPOINTS.platform.notifications)
  list(@Query() query: Record<string, unknown>) {
    return this.monitor.list(query);
  }

  @Post(ENDPOINTS.platform.notificationRetry(':id'))
  @HttpCode(200)
  retry(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.monitor.retry(user, id, body);
  }
}
