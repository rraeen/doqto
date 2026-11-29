import { Module } from '@nestjs/common';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { PharmacyDeliveryFeeController } from './pharmacy-delivery-fee.controller';
import { PharmacyDeliveryFeeService } from './pharmacy-delivery-fee.service';

/** The platform delivery fee by distance (PH-100). Models, audit and providers are global. */
@Module({
  imports: [ConsoleAuthModule],
  controllers: [PharmacyDeliveryFeeController],
  providers: [PharmacyDeliveryFeeService],
  exports: [PharmacyDeliveryFeeService],
})
export class PharmacyDeliveryFeeModule {}
