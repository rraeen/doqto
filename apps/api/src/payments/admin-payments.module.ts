import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { PlatformAuthGuard } from '../console-auth/platform-auth.guard';
import { AdminPaymentsController } from './admin-payments.controller';
import { AdminPaymentsService } from './admin-payments.service';
import { PaymentsModule } from './payments.module';

/** AD-04: the team's view of appointment payments. */
@Module({
  imports: [PaymentsModule, ConsoleAuthModule, AuditModule],
  controllers: [AdminPaymentsController],
  providers: [AdminPaymentsService, PlatformAuthGuard],
})
export class AdminPaymentsModule {}
