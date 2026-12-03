import { Module } from '@nestjs/common';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { DoctorsModule } from '../doctors/doctors.module';
import { AdminDoctorsController } from './admin-doctors.controller';
import { AdminDoctorsService } from './admin-doctors.service';
import { PlatformClinicsController } from './platform-clinics.controller';
import { PlatformClinicsService } from './platform-clinics.service';
import { PlatformDoctorsController } from './platform-doctors.controller';
import { PlatformDoctorsService } from './platform-doctors.service';
import { PlatformProviderTotalsController } from './platform-provider-totals.controller';
import { PlatformProviderTotalsService } from './platform-provider-totals.service';

/**
 * Admin panel API: the older founder-only routes (role `admin`) and the Doqto team's doctors list
 * and its hospitals / clinics (AD-01, AD-02, platform permissions).
 */
@Module({
  imports: [DoctorsModule, ConsoleAuthModule],
  controllers: [
    AdminDoctorsController,
    PlatformDoctorsController,
    PlatformClinicsController,
    PlatformProviderTotalsController,
  ],
  providers: [
    AdminDoctorsService,
    PlatformDoctorsService,
    PlatformClinicsService,
    PlatformProviderTotalsService,
  ],
})
export class AdminModule {}
