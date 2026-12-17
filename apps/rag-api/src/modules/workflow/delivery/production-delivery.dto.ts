import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { DELIVERY_CHECK_NAMES } from './runtime';

export class DeliverySourceDto {
  @IsIn(['repository', 'artifact'])
  kind!: 'repository' | 'artifact';

  @ValidateIf((value: DeliverySourceDto) => value.kind === 'repository')
  @IsIn(['github', 'gitee', 'gitlab'])
  provider?: 'github' | 'gitee' | 'gitlab';

  @ValidateIf((value: DeliverySourceDto) => value.kind === 'repository')
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  repositoryId?: string;

  @ValidateIf((value: DeliverySourceDto) => value.kind === 'artifact')
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  artifactId?: string;
}

export class ProposeChangeSpecDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  baseCommit!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(128, { each: true })
  acceptanceIds!: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(1_024, { each: true })
  writePaths!: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(DELIVERY_CHECK_NAMES, { each: true })
  requiredChecks!: string[];

  @ValidateNested()
  @Type(() => DeliverySourceDto)
  source!: DeliverySourceDto;

  @IsOptional()
  @IsIn(['frontend', 'backend'])
  role?: 'frontend' | 'backend';
}

export class ApproveChangeSpecDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/i)
  digest!: string;

  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  comment?: string;
}

export class StartDeliveryCodingDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/i)
  specDigest!: string;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class ReviewDeliveryCandidateDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/i)
  candidateDigest!: string;

  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  comment?: string;

  @IsOptional()
  @IsUUID()
  reviewId?: string;
}

export class ReworkDeliveryDto {
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  feedback?: string;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class CancelDeliveryDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class StartDeliveryDeploymentDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  @Matches(/^[a-z][a-z0-9_-]{0,31}$/)
  environment?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  @Matches(/^[A-Za-z0-9_.:-]{1,128}$/)
  requestId?: string;
}

export class RollbackDeliveryDeploymentDto {
  @IsBoolean()
  confirmRollback!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class DecideBusinessAcceptanceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @Matches(/^[A-Za-z0-9_.:-]{1,80}$/)
  acceptanceId!: string;

  @IsIn(['passed', 'rejected'])
  decision!: 'passed' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  comment?: string;
}

export class CreateDeliveryPullRequestDto {
  @IsBoolean()
  confirmCreatePullRequest!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  body?: string;
}
