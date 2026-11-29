import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { PlatformAuthGuard } from '../console-auth/platform-auth.guard';
import { ZonesController } from './zones.controller';
import { ZonesService } from './zones.service';

@Module({
  imports: [ConsoleAuthModule, AuditModule],
  controllers: [ZonesController],
  providers: [ZonesService, PlatformAuthGuard],
})
export class ZonesModule {}
