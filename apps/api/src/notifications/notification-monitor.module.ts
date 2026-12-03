import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { PlatformAuthGuard } from '../console-auth/platform-auth.guard';
import { PlatformNotificationsController } from './notification-monitor.controller';
import { NotificationMonitorService } from './notification-monitor.service';

/** Separate from `NotificationsModule`, which `ConsoleAuthModule` itself imports. */
@Module({
  imports: [ConsoleAuthModule, AuditModule],
  controllers: [PlatformNotificationsController],
  providers: [NotificationMonitorService, PlatformAuthGuard],
})
export class NotificationMonitorModule {}
