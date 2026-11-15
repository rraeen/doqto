import type { Affiliation, AffiliationCandidateList, AffiliationList } from '@doqto/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { UseGuards } from '@nestjs/common';
import { Public } from '../auth/decorators';
import { ConsoleAuthGuard, CurrentConsoleUser, type ConsoleUser } from './console-auth.guard';
import { AffiliationsService } from './affiliations.service';

/**
 * Doctors at a Hospital / Clinic. The same routes serve the doctor service and the Hospital /
 * Clinic service; which side the caller is decides what is allowed (ADR 0009).
 */
@ApiTags('console-affiliations')
@Public()
@UseGuards(ConsoleAuthGuard)
@Controller('console/workspaces/:id/affiliations')
export class AffiliationsController {
  constructor(private readonly affiliations: AffiliationsService) {}

  @Get()
  list(@CurrentConsoleUser() user: ConsoleUser, @Param('id') id: string): Promise<AffiliationList> {
    return this.affiliations.list(user.id, id);
  }

  /** Who this service can link with, found by typed words. */
  @Get('candidates')
  candidates(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
    @Query('q') q = '',
  ): Promise<AffiliationCandidateList> {
    return this.affiliations.candidates(user.id, id, String(q).slice(0, 100));
  }

  /** A clinic invites a doctor (`doctor`), or a doctor asks to join a clinic (`facility`). */
  @Post()
  create(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Affiliation> {
    return this.affiliations.create(user.id, id, body);
  }

  /** The other side accepts or declines. */
  @Post(':affiliationId/respond')
  @HttpCode(HttpStatus.OK)
  respond(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
    @Param('affiliationId') affiliationId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Affiliation> {
    return this.affiliations.respond(user.id, id, affiliationId, body);
  }

  /** Either side ends the link, or the side that started it withdraws it. */
  @Post(':affiliationId/end')
  @HttpCode(HttpStatus.OK)
  end(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
    @Param('affiliationId') affiliationId: string,
  ): Promise<Affiliation> {
    return this.affiliations.end(user.id, id, affiliationId);
  }

  /** The clinic changes the title; the doctor changes what the front desk may do. */
  @Patch(':affiliationId')
  update(
    @CurrentConsoleUser() user: ConsoleUser,
    @Param('id') id: string,
    @Param('affiliationId') affiliationId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Affiliation> {
    return this.affiliations.update(user.id, id, affiliationId, body);
  }
}
