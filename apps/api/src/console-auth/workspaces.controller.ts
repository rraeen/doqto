import {
  PHOTO_MAX_BYTES,
  type DoctorReviewsConsole,
  type PublicReview,
  WORKSPACE_TYPES,
  normalizeKind,
  type MyProfile,
  type Schedule,
  type Workspace,
  type WorkspaceDetail,
  type WorkspaceType,
} from '@doqto/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiConsumes } from '@nestjs/swagger';
import { ApiProperty, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsObject,
  ValidateNested,
} from 'class-validator';
import { Public } from '../auth/decorators';
import { ConsoleAuthGuard, CurrentConsoleUser, type ConsoleUser } from './console-auth.guard';
import { PutScheduleDto } from '../schedules/dto/schedule.dto';
import { requireFile, SingleFile, type UploadedBlob } from '../common/http/upload';
import { PlaceQueryDto } from './dto/place-query.dto';
import { UnitProfileService } from './unit-profile.service';
import { UnitReviewsService } from './unit-reviews.service';
import { UnitScheduleService } from './unit-schedule.service';
import { DevSeedService } from './dev-seed.service';
import { WorkspacesService } from './workspaces.service';

export class ApplicationItemDto {
  @ApiProperty({
    enum: WORKSPACE_TYPES,
    description: 'The old name `clinic` is still accepted and means `doctor`',
  })
  @Transform(({ value }: { value: unknown }) => normalizeKind(value))
  @IsIn(WORKSPACE_TYPES)
  kind!: WorkspaceType;

  @ApiProperty({
    description: 'The answers to the form of this service (packages/shared unit-forms)',
  })
  @IsObject()
  profile!: Record<string, unknown>;
}

export class SaveProfileDto {
  @ApiProperty({ description: 'The whole doctor form (packages/shared unit-forms)' })
  @IsObject()
  profile!: Record<string, unknown>;
}

export class ApplyDto {
  @ApiProperty({ type: [ApplicationItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(WORKSPACE_TYPES.length)
  @ValidateNested({ each: true })
  @Type(() => ApplicationItemDto)
  @ArrayUnique((a: ApplicationItemDto) => a.kind)
  applications!: ApplicationItemDto[];
}

/**
 * The services (clinic, lab, pharmacy) the signed-in account applied for and where each application
 * is. Public to the global patient guard; `ConsoleAuthGuard` requires a console session.
 */
@ApiTags('console-workspaces')
@Public()
@UseGuards(ConsoleAuthGuard)
@Controller('console/workspaces')
export class WorkspacesController {
  constructor(
    private readonly workspaces: WorkspacesService,
    private readonly schedule: UnitScheduleService,
    private readonly profile: UnitProfileService,
    private readonly reviews: UnitReviewsService,
  ) {}

  @Get()
  list(@CurrentConsoleUser() user: ConsoleUser): Promise<Workspace[]> {
    return this.workspaces.list(user.id);
  }

  /** One service with its application form answers, only if the account is a member of it. */
  @Get(':id')
  one(@CurrentConsoleUser() user: ConsoleUser, @Param('id') id: string): Promise<WorkspaceDetail> {
    return this.workspaces.detail(user.id, id);
  }

  /** The owner deletes a service that is not live (saved, sent back or rejected). */
  @Delete(':id')
  remove(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
  ): Promise<{ deleted: true }> {
    return this.workspaces.remove(user.id, id);
  }

  /** The doctor's own profile: what patients see now, and the change waiting for approval. */
  @Get(':id/profile')
  getProfile(@CurrentConsoleUser() user: ConsoleUser, @Param('id') id: string): Promise<MyProfile> {
    return this.profile.get(user.id, id);
  }

  /** Keeps the edited profile as a pending change; patients see it only once Doqto approves. */
  @Put(':id/profile')
  putProfile(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
    @Body() body: SaveProfileDto,
  ): Promise<MyProfile> {
    return this.profile.save(user.id, id, body);
  }

  @Put(':id/profile/photo')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(SingleFile(PHOTO_MAX_BYTES))
  putProfilePhoto(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
    @UploadedFile() file: UploadedBlob | undefined,
  ): Promise<MyProfile> {
    return this.profile.uploadPhoto(user.id, id, requireFile(file));
  }

  @Delete(':id/profile')
  withdrawProfile(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
  ): Promise<MyProfile> {
    return this.profile.withdraw(user.id, id);
  }

  /** The weekly hours patients can book in, for an approved clinic or doctor service. */
  @Get(':id/schedule')
  getSchedule(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
    @Query() q: PlaceQueryDto,
  ): Promise<Schedule> {
    return this.schedule.get(user.id, id, q.placeId);
  }

  /** The doctor's approved reviews, and how many are still waiting for the Doqto team. */
  @Get(':id/reviews')
  listReviews(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
  ): Promise<DoctorReviewsConsole> {
    return this.reviews.list(user.id, id, query);
  }

  /** The owner's one public reply to an approved review; editable for 48 hours. */
  @Put(':id/reviews/:reviewId/reply')
  replyToReview(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
    @Param('reviewId') reviewId: string,
    @Body() body: unknown,
  ): Promise<PublicReview> {
    return this.reviews.reply(user.id, id, reviewId, body);
  }

  @Put(':id/schedule')
  putSchedule(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
    @Body() body: PutScheduleDto,
    @Query() q: PlaceQueryDto,
  ): Promise<Schedule> {
    return this.schedule.put(user.id, id, body, q.placeId);
  }
}

/** Apply for one or more services, each with its form. */
@ApiTags('console-workspaces')
@Public()
@UseGuards(ConsoleAuthGuard)
@Controller('console/applications')
export class ApplicationsController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  apply(@CurrentConsoleUser() user: ConsoleUser, @Body() body: ApplyDto): Promise<Workspace[]> {
    return this.workspaces.apply(user.id, body.applications);
  }
}

/** Demo mode only: one click creates every service with dummy data, already approved. */
@ApiTags('console-dev')
@Public()
@UseGuards(ConsoleAuthGuard)
@Controller('console/dev')
export class DevSeedController {
  constructor(private readonly seed: DevSeedService) {}

  @Post('seed-services')
  @HttpCode(HttpStatus.OK)
  seedServices(@CurrentConsoleUser() user: ConsoleUser): Promise<Workspace[]> {
    return this.seed.seedServices(user);
  }
}
