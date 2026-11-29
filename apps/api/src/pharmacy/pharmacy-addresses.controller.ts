import type { PharmacyAddress, PharmacyAddressList } from '@doqto/shared';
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
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { PharmacyAddressesService } from './pharmacy-addresses.service';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';

const WRITE_LIMIT = { default: { limit: 60, ttl: 60_000 } };

/**
 * The signed-in patient's saved addresses (PH-41). Always the caller's own: the user id comes from
 * the token, never the path or body; another patient's id is 404. 404 everywhere unless
 * `PHARMACY_ENABLED`.
 */
@ApiTags('pharmacy-addresses')
@ApiBearerAuth()
@UseGuards(PharmacyEnabledGuard)
@Controller('me/addresses')
export class PharmacyAddressesController {
  constructor(private readonly addresses: PharmacyAddressesService) {}

  @Get()
  @ApiOkResponse({ description: 'PharmacyAddressList: the default first, then newest first.' })
  list(@CurrentUser() user: AuthUser): Promise<PharmacyAddressList> {
    return this.addresses.list(user.id);
  }

  @Post()
  @Throttle(WRITE_LIMIT)
  @ApiCreatedResponse({
    description:
      'PharmacyAddress. The first address is the default; isDefault true makes this the only default. 400 VALIDATION_FAILED; 409 CONFLICT at 10 addresses.',
  })
  create(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<PharmacyAddress> {
    return this.addresses.create(user.id, body);
  }

  @Patch(':id')
  @Throttle(WRITE_LIMIT)
  @ApiOkResponse({ description: 'PharmacyAddress. 400 VALIDATION_FAILED; 404 NOT_FOUND.' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PharmacyAddress> {
    return this.addresses.update(user.id, id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle(WRITE_LIMIT)
  @ApiNoContentResponse({
    description: 'Deleted. Deleting the default makes the newest other address the default. 404.',
  })
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<void> {
    return this.addresses.remove(user.id, id);
  }
}
