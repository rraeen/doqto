import type { FacilityPage, FacilityProfile, SearchResponse } from '@doqto/shared';
import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { AppException } from '../common/http/app-exception';
import { FacilitiesService } from './facilities.service';
import { FacilitySearchQueryDto, SearchQueryDto } from './dto/facilities.dto';

/** Hospitals and clinics: public, listed ones only. */
@ApiTags('facilities')
@Public()
@Controller()
export class FacilitiesController {
  constructor(private readonly facilities: FacilitiesService) {}

  @Get('facilities')
  @ApiOkResponse({ description: 'FacilityPage' })
  list(@Query() q: FacilitySearchQueryDto): Promise<FacilityPage> {
    return this.facilities.list({ city: q.city, q: q.q, cursor: q.cursor, limit: q.limit });
  }

  @Get('facilities/:slug')
  @ApiOkResponse({ description: 'FacilityProfile' })
  profile(@Param('slug') slug: string): Promise<FacilityProfile> {
    if (!/^[a-z0-9-]{3,120}$/.test(slug))
      throw AppException.notFound('Hospital or clinic not found');
    return this.facilities.profileBySlug(slug);
  }

  /** One box: hospitals and clinics, and doctors. */
  @Get('search')
  @ApiOkResponse({ description: 'SearchResponse' })
  search(@Query() q: SearchQueryDto): Promise<SearchResponse> {
    return this.facilities.search({ q: q.q, city: q.city });
  }
}
