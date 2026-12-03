import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { loggerParams } from './common/logging/logger';
import { AppConfig } from './config/app-config.service';
import { ClientIpThrottlerGuard } from './common/http/client-ip-throttler.guard';
import { AppConfigModule } from './config/config.module';
import { AuditModule } from './audit/audit.module';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { IntegrationsModule } from './integrations';
import { AccountModule } from './account/account.module';
import { AdminModule } from './admin/admin.module';
import { AdminBookingsModule } from './appointments/admin-bookings.module';
import { AppointmentsModule } from './appointments/appointments.module';
import { AuthModule } from './auth/auth.module';
import { ConsoleAuthModule } from './console-auth/console-auth.module';
import { ZonesModule } from './zones/zones.module';
import { ClinicsModule } from './clinics/clinics.module';
import { DoctorsModule } from './doctors/doctors.module';
import { JobsModule } from './jobs/jobs.module';
import { NotificationMonitorModule } from './notifications/notification-monitor.module';
import { PlatformSettingsModule } from './settings/platform-settings.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AdminPaymentsModule } from './payments/admin-payments.module';
import { PaymentsModule } from './payments/payments.module';
import { ChatModule } from './chat/chat.module';
import { QueueModule } from './queue/queue.module';
import { FacilitiesModule } from './facilities/facilities.module';
import { FavouritesModule } from './favourites/favourites.module';
import { LabsModule } from './labs/labs.module';
import { PharmacyAdminModule } from './pharmacy/pharmacy-admin.module';
import { PharmacyDeliveryFeeModule } from './pharmacy/pharmacy-delivery-fee.module';
import { PharmacyAddressesModule } from './pharmacy/pharmacy-addresses.module';
import { PharmacyCasesModule } from './pharmacy/pharmacy-cases.module';
import { PharmacyFulfilmentModule } from './pharmacy/pharmacy-fulfilment.module';
import { PharmacyOrdersModule } from './pharmacy/pharmacy-orders.module';
import { PharmacyCartModule } from './pharmacy/pharmacy-cart.module';
import { PharmacyInvoicesModule } from './pharmacy/pharmacy-invoices.module';
import { PharmacyAlertsModule } from './pharmacy/pharmacy-alerts.module';
import { PharmacyRevenueModule } from './pharmacy/pharmacy-revenue.module';
import { PharmacySettlementsModule } from './pharmacy/pharmacy-settlements.module';
import { PharmacyPublicModule } from './pharmacy/pharmacy-public.module';
import { PharmacyShopModule } from './pharmacy/pharmacy-shop.module';
import { RecordsModule } from './records/records.module';
import { ReviewsModule } from './reviews/reviews.module';
import { SchedulesModule } from './schedules/schedules.module';
import { StatusModule } from './status/status.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    AppConfigModule,
    IntegrationsModule.forRoot(),
    LoggerModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) =>
        loggerParams({ LOG_LEVEL: config.get('LOG_LEVEL'), NODE_ENV: config.get('NODE_ENV') }),
    }),
    ThrottlerModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        throttlers: [
          {
            name: 'default',
            ttl: config.get('THROTTLE_TTL_SECONDS') * 1000,
            limit: config.get('THROTTLE_LIMIT'),
          },
        ],
      }),
    }),
    DatabaseModule,
    AuditModule,
    HealthModule,
    AuthModule,
    ConsoleAuthModule,
    ZonesModule,
    UsersModule,
    DoctorsModule,
    ClinicsModule,
    SchedulesModule,
    AppointmentsModule,
    QueueModule,
    ChatModule,
    StatusModule,
    NotificationsModule,
    NotificationMonitorModule,
    PlatformSettingsModule,
    PaymentsModule,
    AdminPaymentsModule,
    AdminBookingsModule,
    ReviewsModule,
    RecordsModule,
    LabsModule,
    PharmacyShopModule,
    PharmacyPublicModule,
    PharmacyRevenueModule,
    PharmacyAlertsModule,
    PharmacySettlementsModule,
    PharmacyInvoicesModule,
    PharmacyCartModule,
    PharmacyAddressesModule,
    PharmacyOrdersModule,
    PharmacyFulfilmentModule,
    PharmacyCasesModule,
    PharmacyAdminModule,
    PharmacyDeliveryFeeModule,
    FavouritesModule,
    FacilitiesModule,
    AccountModule,
    AdminModule,
    JobsModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ClientIpThrottlerGuard }],
})
export class AppModule {}
