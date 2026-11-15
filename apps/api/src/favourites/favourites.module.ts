import { Module } from '@nestjs/common';
import { FavouritesController } from './favourites.controller';
import { FavouritesService } from './favourites.service';

/**
 * A patient's saved doctors. Never imports payments or reviews: saving a doctor changes nothing
 * about ranking, and the number of saves is not kept or shown.
 */
@Module({
  controllers: [FavouritesController],
  providers: [FavouritesService],
})
export class FavouritesModule {}
