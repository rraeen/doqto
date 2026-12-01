import { ENDPOINTS } from '@doqto/shared';
import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { TeamService } from './team.service';

/** The invitee has no session yet: preview the roles, then set a password. */
@ApiTags('platform-team')
@Public()
@Controller()
export class TeamInvitePublicController {
  constructor(private readonly team: TeamService) {}

  @Get(ENDPOINTS.platform.teamInvitePreview)
  preview(@Query('token') token?: string) {
    return this.team.preview(token ?? '');
  }

  @Post(ENDPOINTS.platform.teamInviteAccept)
  accept(@Body() body: unknown) {
    return this.team.accept(body);
  }
}