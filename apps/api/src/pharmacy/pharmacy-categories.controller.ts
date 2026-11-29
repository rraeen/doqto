import type { PharmacyCategory, PharmacyCategoryList } from '@doqto/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  ConsoleAuthGuard,
  CurrentConsoleUser,
  type ConsoleUser,
} from '../console-auth/console-auth.guard';
import { PharmacyCategoriesService } from './pharmacy-categories.service';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';

/**
 * The shop's categories in the console (PH-14). Off (404) unless `PHARMACY_ENABLED`; then a
 * console session that belongs to the approved pharmacy. Reading is for any member, changing for
 * the owner (until PH-22).
 */
@ApiTags('console-pharmacy')
@Public()
@UseGuards(PharmacyEnabledGuard, ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/pharmacy/categories')
export class PharmacyCategoriesController {
  constructor(private readonly categories: PharmacyCategoriesService) {}

  @Get()
  @ApiOkResponse({ description: 'PharmacyCategoryList, by order, with productCount.' })
  list(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
  ): Promise<PharmacyCategoryList> {
    return this.categories.listFor(u.id, unitId);
  }

  @Post()
  @ApiCreatedResponse({
    description:
      'PharmacyCategory. Body CreatePharmacyCategoryRequest. 400 VALIDATION_FAILED; 409 CONFLICT (name in use, or 50 reached).',
  })
  create(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<PharmacyCategory> {
    return this.categories.create(u.id, unitId, body);
  }

  // Declared before `:categoryId` so "order" is never read as an id.
  @Put('order')
  @ApiOkResponse({
    description:
      'PharmacyCategoryList. Body ReorderPharmacyCategoriesRequest (all ids). 409 CONFLICT if the ids are not exactly the shop categories.',
  })
  reorder(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<PharmacyCategoryList> {
    return this.categories.reorder(u.id, unitId, body);
  }

  @Patch(':categoryId')
  @ApiOkResponse({
    description: 'PharmacyCategory. Body UpdatePharmacyCategoryRequest. 404; 409 name in use.',
  })
  update(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<PharmacyCategory> {
    return this.categories.update(u.id, unitId, categoryId, body);
  }

  @Delete(':categoryId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'Deleted. 404; 409 CONFLICT while the category has products (details.productCount).',
  })
  remove(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('categoryId') categoryId: string,
  ): Promise<void> {
    return this.categories.remove(u.id, unitId, categoryId);
  }
}
