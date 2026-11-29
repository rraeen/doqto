import { Module } from '@nestjs/common';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { PharmacyAdminController } from './pharmacy-admin.controller';
import { PharmacyAdminService } from './pharmacy-admin.service';

/** The Doqto team's pharmacy screens (PH-23). Models, audit and providers come from global modules. */
@Module({
  imports: [ConsoleAuthModule],
  controllers: [PharmacyAdminController],
  providers: [PharmacyAdminService],
})
export class PharmacyAdminModule {}
