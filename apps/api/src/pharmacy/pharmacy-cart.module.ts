import { Module } from '@nestjs/common';
import { PharmacyAddressesModule } from './pharmacy-addresses.module';
import { PharmacyDeliveryFeeModule } from './pharmacy-delivery-fee.module';
import { PharmacyCartController } from './pharmacy-cart.controller';
import { PharmacyCartService } from './pharmacy-cart.service';

/** The patient's pharmacy cart (PH-33). Models come from the global database module. */
@Module({
  imports: [PharmacyAddressesModule, PharmacyDeliveryFeeModule],
  controllers: [PharmacyCartController],
  providers: [PharmacyCartService],
  exports: [PharmacyCartService],
})
export class PharmacyCartModule {}
