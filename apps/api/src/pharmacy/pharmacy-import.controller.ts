import { PHARMACY_IMPORT_FILE_MAX_BYTES, type PharmacyImportResult } from '@doqto/shared';
import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiConsumes, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators';
import { requireFile, SingleFile, type UploadedBlob } from '../common/http/upload';
import {
  ConsoleAuthGuard,
  CurrentConsoleUser,
  type ConsoleUser,
} from '../console-auth/console-auth.guard';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';
import { PharmacyImportService } from './pharmacy-import.service';

/**
 * Product import from a CSV file (PH-17). Off (404) unless `PHARMACY_ENABLED`. Importing is for
 * the owner (until PH-22); the template is for any member.
 */
@ApiTags('console-pharmacy')
@Public()
@UseGuards(PharmacyEnabledGuard, ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/pharmacy/products/import')
export class PharmacyImportController {
  constructor(private readonly importer: PharmacyImportService) {}

  @Get('template')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="pharmacy-products-template.csv"')
  @ApiOkResponse({
    description: 'CSV file with the PHARMACY_IMPORT_COLUMNS header; prices in rupees.',
  })
  template(@CurrentConsoleUser() u: ConsoleUser, @Param('unitId') unitId: string): Promise<string> {
    return this.importer.template(u.id, unitId);
  }

  /** Multipart `file`: a CSV of up to 2 MB and 1,000 rows. */
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(SingleFile(PHARMACY_IMPORT_FILE_MAX_BYTES))
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOkResponse({
    description:
      'PharmacyImportResult: valid rows saved, invalid rows skipped with a reason. 400 VALIDATION_FAILED (not a CSV, too big, too many rows, wrong header).',
  })
  import(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @UploadedFile() file: UploadedBlob | undefined,
  ): Promise<PharmacyImportResult> {
    return this.importer.import(u.id, unitId, requireFile(file));
  }
}
