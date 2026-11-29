import { Module } from '@nestjs/common';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import {
  PharmacyMyInvoiceController,
  PharmacyShopInvoicesController,
} from './pharmacy-invoices.controller';
import { PharmacyInvoicesService } from './pharmacy-invoices.service';

/** Tax invoices and the GST sales export (PH-63). Models come from the global database module. */
@Module({
  imports: [ConsoleAuthModule],
  controllers: [PharmacyMyInvoiceController, PharmacyShopInvoicesController],
  providers: [PharmacyInvoicesService],
  exports: [PharmacyInvoicesService],
})
export class PharmacyInvoicesModule {}
