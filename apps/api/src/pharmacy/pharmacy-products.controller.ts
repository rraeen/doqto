import {
  PHARMACY_IMAGE_MAX_BYTES,
  type PharmacyProduct,
  type PharmacyProductPage,
} from '@doqto/shared';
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
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { requireFile, SingleFile, type UploadedBlob } from '../common/http/upload';
import {
  ConsoleAuthGuard,
  CurrentConsoleUser,
  type ConsoleUser,
} from '../console-auth/console-auth.guard';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';
import { PharmacyProductsService } from './pharmacy-products.service';

/**
 * The shop's products in the console (PH-15). Off (404) unless `PHARMACY_ENABLED`; then a console
 * session that belongs to the approved pharmacy. Reading is for any member, changing for the owner
 * (until PH-22). Stock routes arrive with PH-16, the CSV import with PH-17.
 */
@ApiTags('console-pharmacy')
@Public()
@UseGuards(PharmacyEnabledGuard, ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/pharmacy/products')
export class PharmacyProductsController {
  constructor(private readonly products: PharmacyProductsService) {}

  @Get()
  @ApiOkResponse({
    description:
      'PharmacyProductPage with total. Query: q (name, brand, generic), categoryId, status (all, active, hidden), stock (all, low, out), cursor, limit.',
  })
  list(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Query() query: unknown,
  ): Promise<PharmacyProductPage> {
    return this.products.list(u.id, unitId, query);
  }

  @Post()
  @ApiCreatedResponse({
    description:
      'PharmacyProduct. Body CreatePharmacyProductRequest (stock is the opening count). 400 VALIDATION_FAILED (price above MRP, bad GST or HSN, restricted drug, category not yours); 409 CONFLICT (SKU in use).',
  })
  create(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<PharmacyProduct> {
    return this.products.create(u.id, unitId, body);
  }

  @Get(':productId')
  @ApiOkResponse({ description: 'PharmacyProduct. 404 NOT_FOUND.' })
  get(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('productId') productId: string,
  ): Promise<PharmacyProduct> {
    return this.products.get(u.id, unitId, productId);
  }

  @Patch(':productId')
  @ApiOkResponse({
    description:
      'PharmacyProduct. Body UpdatePharmacyProductRequest (no stock). A lone price is checked against the stored other one. 400, 404, 409 (SKU in use).',
  })
  update(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('productId') productId: string,
    @Body() body: unknown,
  ): Promise<PharmacyProduct> {
    return this.products.update(u.id, unitId, productId, body);
  }

  @Delete(':productId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Hides the product; its history is kept. 404.' })
  hide(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('productId') productId: string,
  ): Promise<void> {
    return this.products.hide(u.id, unitId, productId);
  }

  /** Multipart `file`: a JPEG, PNG or WebP picture of up to 2 MB. */
  @Post(':productId/images')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(SingleFile(PHARMACY_IMAGE_MAX_BYTES))
  @ApiCreatedResponse({
    description: 'PharmacyProduct. 400 (type or size), 409 (already 5 pictures), 404.',
  })
  addImage(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('productId') productId: string,
    @UploadedFile() file: UploadedBlob | undefined,
  ): Promise<PharmacyProduct> {
    return this.products.addImage(u.id, unitId, productId, requireFile(file));
  }

  @Delete(':productId/images/:index')
  @ApiOkResponse({ description: 'PharmacyProduct without that picture. 404.' })
  removeImage(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('productId') productId: string,
    @Param('index') index: string,
  ): Promise<PharmacyProduct> {
    return this.products.removeImage(u.id, unitId, productId, index);
  }
}
