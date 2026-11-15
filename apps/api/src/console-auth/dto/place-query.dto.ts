import { OBJECT_ID_REGEX } from '@doqto/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { Optional } from '../../common/http/optional';

/** `?placeId=`: which of a doctor's places to work on. Without it, the doctor's own place. */
export class PlaceQueryDto {
  @ApiPropertyOptional({ description: 'A place the doctor works at; their own place when omitted' })
  @Optional()
  @Matches(OBJECT_ID_REGEX, { message: 'Expected a 24-character hex id' })
  placeId?: string;
}
