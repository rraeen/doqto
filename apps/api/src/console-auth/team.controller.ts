import { ENDPOINTS } from '@doqto/shared';
import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { CurrentPlatformUser, PlatformAuthGuard, type PlatformUser } from './platform-auth.guard';
import { RequirePlatformPermission } from './platform-permission';
import { PlatformTotpService } from './platform-totp.service';
import { TeamService } from './team.service';

/** Super admin: list the team, invite, resend and cancel. */
@ApiTags('platform-team')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('team.manage')
@Controller()
export class TeamController {
  constructor(
    private readonly team: TeamService,
    private readonly totp: PlatformTotpService,
  ) {}

  @Get(ENDPOINTS.platform.team)
  list(@Query() query: Record<string, unknown>) {
    return this.team.list(query);
  }

  @Post(ENDPOINTS.platform.teamMemberDisable(':id'))
  disable(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.team.disable(user.id, id, body);
  }

  @Put(ENDPOINTS.platform.teamMember(':id'))
  update(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.team.update(user.id, id, body);
  }

  @Post(ENDPOINTS.platform.teamInvites)
  invite(@CurrentPlatformUser() user: PlatformUser, @Body() body: unknown) {
    return this.team.invite(user.id, body);
  }

  @Post(ENDPOINTS.platform.teamInvite(':id'))
  resend(@CurrentPlatformUser() user: PlatformUser, @Param('id') id: string) {
    return this.team.resend(user.id, id);
  }

  @Delete(ENDPOINTS.platform.teamInvite(':id'))
  cancel(@CurrentPlatformUser() user: PlatformUser, @Param('id') id: string) {
    return this.team.cancel(user.id, id);
  }

  @Post(ENDPOINTS.platform.teamMemberTotpReset(':id'))
  resetTotp(@CurrentPlatformUser() user: PlatformUser, @Param('id') id: string) {
    return this.totp.reset(user, id);
  }
}
