import {
  ENDPOINTS,
  LAB_REPORT_MAX_BYTES,
  type HealthRecord,
  type LabBooking,
  type LabBookingList,
  type LabCatalogue,
  type LabCategory,
  type LabCollectors,
  type LabConsoleBooking,
  type LabConsoleBookingList,
  type LabCompareList,
  type LabList,
  type LabAuditList,
  type LabProfile,
  type LabReportAccessList,
  type LabReportLink,
  type LabSettings,
  type LabTest,
} from '@doqto/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Public } from '../auth/decorators';
import { requireFile, SingleFile, type UploadedBlob } from '../common/http/upload';
import { PlatformAuthGuard } from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import {
  ConsoleAuthGuard,
  CurrentConsoleUser,
  type ConsoleUser,
} from '../console-auth/console-auth.guard';
import { ConsoleLabService } from './console-lab.service';
import { LabAuditService } from './lab-audit.service';
import { LabReportAccessService } from './lab-report-access.service';
import { LabSettingsService } from './lab-settings.service';
import { LabsService } from './labs.service';

/** Labs on the patient site. Browsing is public; sending a request needs a patient sign-in. */
@ApiTags('labs')
@Controller('labs')
export class LabsController {
  constructor(private readonly labs: LabsService) {}

  @Public()
  @Get()
  list(@Query('city') city?: string, @Query('q') q?: string): Promise<LabList> {
    return this.labs.list(city, q);
  }

  @Public()
  @Get('compare')
  compare(
    @Query('q') q?: string,
    @Query('sort') sort?: string,
    @Query('city') city?: string,
  ): Promise<LabCompareList> {
    return this.labs.compare(q, sort === 'nearest' ? 'nearest' : 'price', city);
  }

  @Public()
  @Get(':slug')
  one(@Param('slug') slug: string): Promise<LabProfile> {
    return this.labs.profile(slug);
  }

  @ApiBearerAuth()
  @Post(':slug/bookings')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  book(
    @CurrentUser() user: AuthUser,
    @Param('slug') slug: string,
    @Body() body: unknown,
  ): Promise<LabBooking> {
    return this.labs.create(user.id, slug, body);
  }
}

/** The signed-in patient's own lab bookings. */
@ApiTags('labs')
@ApiBearerAuth()
@Controller('me/lab-bookings')
export class MyLabBookingsController {
  constructor(
    private readonly labs: LabsService,
    private readonly access: LabReportAccessService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<LabBookingList> {
    return this.labs.mine(user.id);
  }

  @Get(':id')
  one(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<LabBooking> {
    return this.labs.one(user.id, id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<LabBooking> {
    return this.labs.cancel(user.id, id);
  }

  @Post(':id/reschedule')
  @HttpCode(HttpStatus.OK)
  reschedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<LabBooking> {
    return this.labs.reschedule(user.id, id, body);
  }

  @Get(':id/report')
  report(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<LabReportLink> {
    return this.labs.reportLink(user.id, id);
  }

  /** Who from the lab opened this report. The patient's own downloads are not listed. */
  @Get(':id/access')
  opens(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<LabReportAccessList> {
    return this.access.forPatient(user.id, id);
  }

  /** Keep a copy of the report in the patient's Records (again, if they deleted it). */
  @Post(':id/records')
  @HttpCode(HttpStatus.OK)
  saveToRecords(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<HealthRecord> {
    return this.labs.saveReportToRecords(user.id, id);
  }
}

/**
 * The lab's own screens. The lab service is named in the path; the member needs the permission for
 * each action (`catalogue`, `bookings`, `collection`, `reports`), and the owner has them all.
 */
@ApiTags('console-lab')
@Public()
@UseGuards(ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/lab')
export class ConsoleLabController {
  constructor(
    private readonly lab: ConsoleLabService,
    private readonly settings: LabSettingsService,
  ) {}

  @Get('settings')
  settingsOf(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
  ): Promise<LabSettings> {
    return this.settings.get(u.id, unitId);
  }

  @Put('settings')
  updatePublic(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<LabSettings> {
    return this.settings.updatePublic(u.id, unitId, body);
  }

  @Put('photo')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(SingleFile(2 * 1024 * 1024))
  uploadPhoto(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @UploadedFile() file: UploadedBlob | undefined,
  ): Promise<LabSettings> {
    return this.settings.uploadPhoto(u.id, unitId, requireFile(file));
  }

  @Post('review')
  @HttpCode(HttpStatus.OK)
  submitReview(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<LabSettings> {
    return this.settings.submitReview(u.id, unitId, body);
  }

  @Put('hours')
  saveHours(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<LabSettings> {
    return this.settings.saveHours(u.id, unitId, body);
  }

  @Put('collection')
  saveCollection(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<LabSettings> {
    return this.settings.saveCollection(u.id, unitId, body);
  }

  @Put('pause')
  savePause(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<LabSettings> {
    return this.settings.savePause(u.id, unitId, body);
  }

  @Put('emails')
  saveEmails(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<LabSettings> {
    return this.settings.saveEmails(u.id, unitId, body);
  }

  @Get('catalogue')
  catalogue(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
  ): Promise<LabCatalogue> {
    return this.lab.catalogue(u.id, unitId);
  }

  @Post('categories')
  createCategory(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<LabCategory> {
    return this.lab.createCategory(u.id, unitId, body);
  }

  @Post('tests')
  createTest(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<LabTest> {
    return this.lab.createTest(u.id, unitId, body);
  }

  @Patch('tests/:testId')
  updateTest(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('testId') testId: string,
    @Body() body: unknown,
  ): Promise<LabTest> {
    return this.lab.updateTest(u.id, unitId, testId, body);
  }

  @Get('bookings')
  bookings(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Query('status') status?: string,
  ): Promise<LabConsoleBookingList> {
    return this.lab.list(u.id, unitId, status);
  }

  @Get('collectors')
  collectors(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
  ): Promise<LabCollectors> {
    return this.lab.collectors(u.id, unitId);
  }

  @Post('bookings/:bookingId/decision')
  @HttpCode(HttpStatus.OK)
  decide(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('bookingId') bookingId: string,
    @Body() body: unknown,
  ): Promise<LabConsoleBooking> {
    return this.lab.decide(u.id, unitId, bookingId, body);
  }

  @Post('bookings/:bookingId/progress')
  @HttpCode(HttpStatus.OK)
  progress(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('bookingId') bookingId: string,
    @Body() body: unknown,
  ): Promise<LabConsoleBooking> {
    return this.lab.progress(u.id, unitId, bookingId, body);
  }

  @Put('bookings/:bookingId/payment')
  payment(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('bookingId') bookingId: string,
    @Body() body: unknown,
  ): Promise<LabConsoleBooking> {
    return this.lab.recordPayment(u.id, unitId, bookingId, body);
  }

  @Put('bookings/:bookingId/assignee')
  assign(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('bookingId') bookingId: string,
    @Body() body: unknown,
  ): Promise<LabConsoleBooking> {
    return this.lab.assign(u.id, unitId, bookingId, body);
  }

  /** A short-lived link. Writes a log row and does not send the file. */
  @Get('bookings/:bookingId/report')
  openReport(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('bookingId') bookingId: string,
  ): Promise<LabReportLink> {
    return this.lab.openReport(u.id, unitId, bookingId);
  }

  /** Multipart `file`: the report (PDF or an image, up to 5 MB). */
  @Put('bookings/:bookingId/report')
  @ApiConsumes('multipart/form-data')
  // One text field: `reason`, needed when a report is replaced (LB-12).
  @UseInterceptors(SingleFile(LAB_REPORT_MAX_BYTES, 1))
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  uploadReport(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('bookingId') bookingId: string,
    @UploadedFile() file: UploadedBlob | undefined,
    @Body('reason') reason?: string,
  ): Promise<LabConsoleBooking> {
    return this.lab.uploadReport(u.id, unitId, bookingId, requireFile(file), reason);
  }
}

/** Who opened or downloaded a lab report. Same permission as the personal-data view log. */
@ApiTags('platform-security')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('audit.read')
@Controller()
export class PlatformReportAccessController {
  constructor(
    private readonly access: LabReportAccessService,
    private readonly labAudit: LabAuditService,
  ) {}

  @Get(ENDPOINTS.platform.reportViews)
  list(@Query() query: Record<string, unknown>): Promise<LabReportAccessList> {
    return this.access.forAdmin(query);
  }

  @Get(ENDPOINTS.platform.labAudit)
  labActions(@Query() query: Record<string, unknown>): Promise<LabAuditList> {
    return this.labAudit.forLab(query);
  }
}
