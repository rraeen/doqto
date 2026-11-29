import { Module } from '@nestjs/common';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { JobsModule } from '../jobs/jobs.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PharmacyAddressesModule } from './pharmacy-addresses.module';
import { PharmacyDeliveryFeeModule } from './pharmacy-delivery-fee.module';
import { PharmacyExpiryJobs } from './pharmacy-expiry-jobs.service';
import { PharmacyExpiryService } from './pharmacy-expiry.service';
import { PharmacyPickupExpiryJobs, PharmacyPickupExpiryService } from './pharmacy-pickup-expiry.service';
import { PharmacyLedgerService } from './pharmacy-ledger.service';
import { PharmacyNotificationsService } from './pharmacy-notifications.service';
import { PharmacyOrderPaymentsController } from './pharmacy-order-payments.controller';
import { PharmacyOrdersController } from './pharmacy-orders.controller';
import { PharmacyOrdersService } from './pharmacy-orders.service';
import { PharmacyPaymentJobs } from './pharmacy-payment-jobs.service';
import { PharmacyPaymentsService } from './pharmacy-payments.service';
import { PharmacyRefundService } from './pharmacy-refund.service';
import { PharmacyShopOrdersController } from './pharmacy-shop-orders.controller';
import { PharmacyShopOrdersService } from './pharmacy-shop-orders.service';
import { PharmacyShopModule } from './pharmacy-shop.module';

/** The patient's pharmacy orders, their payment and refunds (PH-43, PH-44). Models come from the global database module. */
@Module({
  imports: [
    ConsoleAuthModule,
    PharmacyAddressesModule,
    PharmacyDeliveryFeeModule,
    PharmacyShopModule,
    JobsModule,
    NotificationsModule,
  ],
  controllers: [
    PharmacyOrdersController,
    PharmacyOrderPaymentsController,
    PharmacyShopOrdersController,
  ],
  providers: [
    PharmacyOrdersService,
    PharmacyPaymentsService,
    PharmacyRefundService,
    PharmacyPaymentJobs,
    PharmacyExpiryService,
    PharmacyExpiryJobs,
    PharmacyPickupExpiryService,
    PharmacyPickupExpiryJobs,
    PharmacyLedgerService,
    PharmacyShopOrdersService,
    PharmacyNotificationsService,
  ],
  exports: [
    PharmacyOrdersService,
    PharmacyPaymentsService,
    PharmacyRefundService,
    PharmacyLedgerService,
    PharmacyNotificationsService,
  ],
})
export class PharmacyOrdersModule {}
