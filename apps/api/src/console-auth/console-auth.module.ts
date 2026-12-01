import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AppConfig } from '../config/app-config.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { AccountCodeService } from './account-code.service';
import { AccountSessionService } from './account-session.service';
import { AffiliationSyncService } from './affiliation-sync.service';
import { DoctorPlacesController } from './doctor-places.controller';
import { DoctorPlacesService } from './doctor-places.service';
import { AffiliationsController } from './affiliations.controller';
import { AffiliationsService } from './affiliations.service';
import { ConsoleAuthController } from './console-auth.controller';
import { ConsoleAuthGuard } from './console-auth.guard';
import { ConsoleAuthService } from './console-auth.service';
import { PharmacyPublishingService } from '../pharmacy/pharmacy-publishing.service';
import { PasswordService } from './password.service';
import { StaffController } from './staff.controller';
import { PlatformMeController } from './platform-me.controller';
import {
  PlatformSecurityController,
  PlatformTotpController,
  PlatformViewLogController,
} from './platform-security.controller';
import { PlatformSecurityService } from './platform-security.service';
import { PlatformTotpService } from './platform-totp.service';
import { PlatformViewLogService } from './platform-view-log.service';
import { PlatformReportsController } from './platform-reports.controller';
import { PlatformReportsService } from './platform-reports.service';
import { PlatformScopeService } from './platform-scope.service';
import { TeamController } from './team.controller';
import { TeamInvitePublicController } from './team-invite-public.controller';
import { TeamService } from './team.service';
import { StaffService } from './staff.service';
import { PlatformAdminSyncService } from './platform-admin-sync.service';
import { PlatformProfileChangesService } from './platform-profile-changes.service';
import { UnitProfileService } from './unit-profile.service';
import { UnitPublishingService } from './unit-publishing.service';
import { DevSeedService } from './dev-seed.service';
import { UnitRemovalService } from './unit-removal.service';
import { UnitReviewsService } from './unit-reviews.service';
import { UnitScheduleService } from './unit-schedule.service';
import {
  PlatformApplicationsController,
  PlatformProfileChangesController,
  PlatformReviewsController,
} from './platform.controller';
import { PlatformApplicationsService } from './platform-applications.service';
import { PlatformAuthGuard } from './platform-auth.guard';
import { PlatformReviewsService } from './platform-reviews.service';
import {
  ApplicationsController,
  DevSeedController,
  WorkspacesController,
} from './workspaces.controller';
import { WorkspacesService } from './workspaces.service';

/** Register, sign-in and password reset for doctors, clinics, labs and pharmacies. */
@Module({
  imports: [
    ReviewsModule,
    NotificationsModule,
    JwtModule.registerAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        secret: config.get('JWT_ACCESS_SECRET'),
        signOptions: { algorithm: 'HS256', expiresIn: config.get('JWT_ACCESS_TTL') },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [
    ConsoleAuthController,
    WorkspacesController,
    ApplicationsController,
    DevSeedController,
    DevSeedController,
    AffiliationsController,
    DoctorPlacesController,
    StaffController,
    PlatformApplicationsController,
    PlatformProfileChangesController,
    PlatformReviewsController,
    PlatformMeController,
    PlatformTotpController,
    PlatformViewLogController,
    PlatformSecurityController,
    PlatformReportsController,
    // Preview and accept are literal paths. They must be registered before
    // `POST /platform/team/invites/:id`, or Express treats "accept" as an invite id
    // and asks the invitee to log in.
    TeamInvitePublicController,
    TeamController,
  ],
  providers: [
    ConsoleAuthService,
    AccountCodeService,
    AccountSessionService,
    PasswordService,
    WorkspacesService,
    AffiliationsService,
    AffiliationSyncService,
    DoctorPlacesService,
    StaffService,
    PlatformApplicationsService,
    PlatformProfileChangesService,
    PlatformReviewsService,
    UnitProfileService,
    UnitReviewsService,
    PlatformAdminSyncService,
    UnitPublishingService,
    UnitRemovalService,
    DevSeedService,
    PharmacyPublishingService,
    UnitScheduleService,
    ConsoleAuthGuard,
    PlatformAuthGuard,
    PlatformTotpService,
    PlatformViewLogService,
    PlatformSecurityService,
    PlatformReportsService,
    PlatformScopeService,
    TeamService,
  ],
  exports: [
    PlatformScopeService,
    ConsoleAuthGuard,
    JwtModule,
    WorkspacesService,
    AffiliationsService,
    AffiliationSyncService,
    DoctorPlacesService,
  ],
})
export class ConsoleAuthModule {}
