import { Module } from '@nestjs/common';
import { PharmacyAddressesController } from './pharmacy-addresses.controller';
import { PharmacyAddressesService } from './pharmacy-addresses.service';

/** The patient's saved addresses (PH-41). Models come from the global database module. */
@Module({
  controllers: [PharmacyAddressesController],
  providers: [PharmacyAddressesService],
  exports: [PharmacyAddressesService],
})
export class PharmacyAddressesModule {}
