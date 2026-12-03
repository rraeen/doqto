import { Global, Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { PlatformAuthGuard } from '../console-auth/platform-auth.guard';
import { PlatformSettingsController, SupportContactController } from './platform-settings.controller';
import { PlatformSettingsReader } from './platform-settings.reader';
import { PlatformSettingsService } from './platform-settings.service';

/** Global so that checkout and lab booking can read the saved payment windows. */
@Global()
@Module({
  imports: [ConsoleAuthModule, AuditModule],
  controllers: [PlatformSettingsController, SupportContactController],
  providers: [PlatformSettingsReader, PlatformSettingsService, PlatformAuthGuard],
  exports: [PlatformSettingsReader],
})
export class PlatformSettingsModule {}
