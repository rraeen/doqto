import {
  ADMIN_REVIEW_FILTERS,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  REJECTION_NOTE_MAX,
  REJECTION_REASONS,
  type AdminReviewFilter,
  type AdminReviewItem,
  type AdminReviewList,
  type RejectionReason,
  PROFILE_CHANGE_DECISIONS,
  type ProfileChangeDetail,
  type ProfileChangeList,
  APPLICATION_DECISIONS,
  UNIT_STATUSES,
  WORKSPACE_TYPES,
  normalizeKind,
  type ApplicationDetail,
  type ApplicationList,
  type UnitStatus,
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
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { PlatformReviewsService } from './platform-reviews.service';
import { Public } from '../auth/decorators';
import { RequirePlatformPermission } from './platform-permission';
import { Optional } from '../common/http/optional';
import { PlatformApplicationsService } from './platform-applications.service';
import { PlatformProfileChangesService } from './platform-profile-changes.service';
import { CurrentPlatformUser, PlatformAuthGuard, type PlatformUser } from './platform-auth.guard';
import { Transform } from 'class-transformer';
import { AppException } from '../common/http/app-exception';

export class ApplicationsQueryDto {
  @ApiPropertyOptional({ enum: UNIT_STATUSES })
  @Optional()
  @IsIn(UNIT_STATUSES)
  status?: UnitStatus;

  @ApiPropertyOptional({
    enum: WORKSPACE_TYPES,
    description: 'The old name `clinic` is still accepted and means `doctor`',
  })
  @Optional()
  @Transform(({ value }: { value: unknown }) => normalizeKind(value))
  @IsIn(WORKSPACE_TYPES)
  kind?: WorkspaceType;
}

export class ApplicationDecisionDto {
  @ApiProperty({ enum: APPLICATION_DECISIONS })
  @IsIn(APPLICATION_DECISIONS)
  decision!: (typeof APPLICATION_DECISIONS)[number];

  @ApiPropertyOptional({ description: 'Required (5+ characters) unless approving' })
  @Optional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

/** The Doqto team reviews applications from doctors, clinics, labs and pharmacies (admin role). */
@ApiTags('platform-applications')
@Public()
@UseGuards(PlatformAuthGuard)
@Controller('platform/applications')
export class PlatformApplicationsController {
  constructor(private readonly applications: PlatformApplicationsService) {}

  @Get()
  @RequirePlatformPermission('applications.read')
  list(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: ApplicationsQueryDto,
  ): Promise<ApplicationList> {
    return this.applications.list(query, user);
  }

  @Get(':id')
  @RequirePlatformPermission('applications.read')
  one(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
  ): Promise<ApplicationDetail> {
    return this.applications.detail(id, user);
  }

  @Post(':id/decision')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('applications.decide')
  decide(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Body() body: ApplicationDecisionDto,
  ): Promise<ApplicationDetail> {
    if (body.decision !== 'approve' && (body.note?.trim().length ?? 0) < 5) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are invalid',
        {
          issues: [{ path: 'note', message: 'Tell the applicant why (at least 5 characters)' }],
        },
      );
    }
    return this.applications.decide(user, id, { ...body, note: body.note?.trim() });
  }

  @Delete(':id')
  @RequirePlatformPermission('applications.decide')
  remove(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
  ): Promise<{ deleted: true }> {
    return this.applications.remove(user, id);
  }
}

export class ProfileChangeDecisionDto {
  @ApiProperty({ enum: PROFILE_CHANGE_DECISIONS })
  @IsIn(PROFILE_CHANGE_DECISIONS)
  decision!: (typeof PROFILE_CHANGE_DECISIONS)[number];

  @ApiPropertyOptional({ description: 'Required (5+ characters) when rejecting' })
  @Optional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

/** The Doqto team reviews changes doctors made to their profile (admin role). */
@ApiTags('platform-profile-changes')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('profilechanges.decide')
@Controller('platform/profile-changes')
export class PlatformProfileChangesController {
  constructor(private readonly changes: PlatformProfileChangesService) {}

  @Get()
  list(): Promise<ProfileChangeList> {
    return this.changes.list();
  }

  @Get(':id')
  one(@Param('id') id: string): Promise<ProfileChangeDetail> {
    return this.changes.detail(id);
  }

  @Post(':id/decision')
  @HttpCode(HttpStatus.OK)
  decide(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Body() body: ProfileChangeDecisionDto,
  ): Promise<ProfileChangeList> {
    if (body.decision === 'reject' && (body.note?.trim().length ?? 0) < 5) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are invalid',
        {
          issues: [{ path: 'note', message: 'Tell the doctor why (at least 5 characters)' }],
        },
      );
    }
    return this.changes.decide(user, id, { ...body, note: body.note?.trim() });
  }
}

export class ReviewQueueQueryDto {
  @ApiPropertyOptional({ enum: ADMIN_REVIEW_FILTERS })
  @Optional()
  @IsIn(ADMIN_REVIEW_FILTERS)
  state?: AdminReviewFilter;

  @ApiPropertyOptional() @Optional() @IsString() @Length(1, 512) cursor?: string;

  @ApiPropertyOptional({ default: PAGE_LIMIT_DEFAULT })
  @Optional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGE_LIMIT_MAX)
  limit?: number;
}

export class RejectReviewDto {
  @ApiProperty({ enum: REJECTION_REASONS })
  @IsIn(REJECTION_REASONS)
  reason!: RejectionReason;

  @ApiPropertyOptional({ maxLength: REJECTION_NOTE_MAX })
  @Optional()
  @IsString()
  @MaxLength(REJECTION_NOTE_MAX)
  note?: string;
}

/** The Doqto team approves or rejects every review before it goes public (admin role only). */
@ApiTags('platform-reviews')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('reviews.moderate')
@Controller('platform/reviews')
export class PlatformReviewsController {
  constructor(private readonly reviews: PlatformReviewsService) {}

  @Get()
  list(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() q: ReviewQueueQueryDto,
  ): Promise<AdminReviewList> {
    return this.reviews.list(q, user);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  approve(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
  ): Promise<AdminReviewItem> {
    return this.reviews.approve(user, id);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Body() body: RejectReviewDto,
  ): Promise<AdminReviewItem> {
    return this.reviews.reject(user, id, body);
  }
}
