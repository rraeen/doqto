import type { DoctorPlaces } from '@doqto/shared';
import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { ConsoleAuthGuard, CurrentConsoleUser, type ConsoleUser } from './console-auth.guard';
import { DoctorPlacesService } from './doctor-places.service';

/** The places a doctor works at, for the place pickers on the schedule, queue and bookings screens. */
@ApiTags('console-places')
@Public()
@UseGuards(ConsoleAuthGuard)
@Controller('console/workspaces/:id/places')
export class DoctorPlacesController {
  constructor(private readonly places: DoctorPlacesService) {}

  @Get()
  list(@CurrentConsoleUser() user: ConsoleUser, @Param('id') id: string): Promise<DoctorPlaces> {
    return this.places.list(user.id, id);
  }
}
