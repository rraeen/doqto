import { PAGE_LIMIT_DEFAULT, PAGE_LIMIT_MAX } from '@doqto/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsString, Length, Max, Min } from 'class-validator';
import { Optional } from '../../common/http/optional';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Mirrors `FacilitySearchQuerySchema`. */
export class FacilitySearchQueryDto {
  @ApiPropertyOptional({ example: 'Bareilly' })
  @Optional()
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  city?: string;
  @ApiPropertyOptional() @Optional() @Transform(trim) @IsString() @Length(2, 60) q?: string;
  @ApiPropertyOptional() @Optional() @IsString() @Length(1, 512) cursor?: string;
  @ApiPropertyOptional({ default: PAGE_LIMIT_DEFAULT })
  @Optional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGE_LIMIT_MAX)
  limit: number = PAGE_LIMIT_DEFAULT;
}

/** Mirrors `SearchQuerySchema`: the one search box. */
export class SearchQueryDto {
  @ApiPropertyOptional() @Transform(trim) @IsString() @Length(2, 60) q: string;
  @ApiPropertyOptional()
  @Optional()
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  city?: string;
}
