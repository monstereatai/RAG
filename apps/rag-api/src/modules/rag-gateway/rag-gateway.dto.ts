import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  Matches,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class RagSearchDto {
  @IsString()
  @MinLength(1)
  query!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/\S/)
  projectId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/\S/)
  knowledgeBaseId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 5;
}

export class RagProjectSearchDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  @Matches(/\S/)
  query!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/\S/)
  cursor?: string;
}

export class RagContextDto {
  @IsString()
  @MinLength(1)
  task!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/\S/)
  projectId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 5;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  includeRoadmap?: boolean = false;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  matchSkill?: boolean = false;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  skillLimit?: number = 3;
}
