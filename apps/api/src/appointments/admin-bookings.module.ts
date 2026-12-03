import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { PlatformAuthGuard } from '../console-auth/platform-auth.guard';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { AdminBookingsController } from './admin-bookings.controller';
import { AdminBookingsService } from './admin-bookings.service';
import { RefundRequests } from './refund-requests.service';

/** AD-03: the team's view of doctor bookings. */
@Module({
  imports: [PaymentsModule, NotificationsModule, ConsoleAuthModule, AuditModule],
  controllers: [AdminBookingsController],
  providers: [AdminBookingsService, RefundRequests, PlatformAuthGuard],
})
export class AdminBookingsModule {}
