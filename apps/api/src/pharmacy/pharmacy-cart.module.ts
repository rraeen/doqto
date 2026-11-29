import { Module } from '@nestjs/common';
import { PharmacyCartController } from './pharmacy-cart.controller';
import { PharmacyCartService } from './pharmacy-cart.service';

/** The patient's pharmacy cart (PH-33). Models come from the global database module. */
@Module({
  controllers: [PharmacyCartController],
  providers: [PharmacyCartService],
  exports: [PharmacyCartService],
})
export class PharmacyCartModule {}
