import type { FavouriteList } from '@doqto/shared';
import { Controller, Delete, Get, HttpCode, HttpStatus, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { FavouritesService } from './favourites.service';

const WRITE_LIMIT = { default: { limit: 60, ttl: 60_000 } };

/** The signed-in patient's saved doctors. */
@ApiTags('favourites')
@ApiBearerAuth()
@Controller('me/favourites')
export class FavouritesController {
  constructor(private readonly favourites: FavouritesService) {}

  @Get()
  @ApiOkResponse({ description: 'FavouriteList' })
  list(@CurrentUser() user: AuthUser): Promise<FavouriteList> {
    return this.favourites.list(user.id);
  }

  /** Save a doctor. Safe to repeat. */
  @Put(':doctorId')
  @Throttle(WRITE_LIMIT)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async add(@CurrentUser() user: AuthUser, @Param('doctorId') doctorId: string): Promise<void> {
    await this.favourites.add(user.id, doctorId);
  }

  /** Remove a saved doctor. Safe to repeat. */
  @Delete(':doctorId')
  @Throttle(WRITE_LIMIT)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async remove(@CurrentUser() user: AuthUser, @Param('doctorId') doctorId: string): Promise<void> {
    await this.favourites.remove(user.id, doctorId);
  }
}
