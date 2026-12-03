import { Module } from '@nestjs/common';
import { DoctorsModule } from '../doctors/doctors.module';
import { LabsModule } from '../labs/labs.module';
import { FacilitiesController } from './facilities.controller';
import { FacilitiesService } from './facilities.service';

/**
 * Hospitals and clinics, as patients see them. Never imports payments or reviews: nothing a
 * clinic pays can change where it appears, and its page shows no review of its own.
 */
@Module({
  imports: [DoctorsModule, LabsModule],
  controllers: [FacilitiesController],
  providers: [FacilitiesService],
})
export class FacilitiesModule {}
