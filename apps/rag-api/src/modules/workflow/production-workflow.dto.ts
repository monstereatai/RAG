import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  PRODUCTION_ROLES,
  type ProductionRole,
} from './production-workflow.state';

export class StartProductionWorkflowDto {
  @IsOptional()
  @IsUUID()
  requestId?: string;

  @IsOptional()
  @IsUUID()
  threadId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  projectId!: string;

  @IsOptional()
  @IsUUID()
  collaborationProjectId?: string;

  @IsString()
  @MinLength(10)
  @MaxLength(50_000)
  brief!: string;

  @IsOptional()
  @IsInt()
  @Min(6)
  @Max(30)
  maxSteps?: number;

  @IsOptional()
  @IsIn(['auto', 'required', 'risk_based'])
  approvalMode?: 'auto' | 'required' | 'risk_based';

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(PRODUCTION_ROLES, { each: true })
  roles?: ProductionRole[];

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(PRODUCTION_ROLES, { each: true })
  approvalRoles?: ProductionRole[];

  @IsOptional()
  @IsIn(['medium', 'high'])
  riskApprovalThreshold?: 'medium' | 'high';

  @IsOptional()
  @IsIn(['sequential', 'hierarchical'])
  processType?: 'sequential' | 'hierarchical';

  /** 声明式插件组合；未传时使用产研运基础能力包。 */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  pluginKeys?: string[];
}

export class CancelProductionWorkflowDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @IsOptional()
  @IsUUID()
  expectedRunId?: string;
}

export class ResumeProductionWorkflowDto {
  @IsIn(['approved', 'rejected'])
  approval!: 'approved' | 'rejected';

  @IsOptional()
  @Matches(/^[0-9a-f]{64}$/)
  approvalCheckpoint?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4_000)
  feedback?: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(PRODUCTION_ROLES, { each: true })
  rerunRoles?: ProductionRole[];
}

export class ReviseProductionWorkflowDto {
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(PRODUCTION_ROLES, { each: true })
  rerunRoles?: ProductionRole[];

  /** 审核人补充的业务资料、已核验来源或实施约束，仅用于本次修订上下文。 */
  @IsOptional()
  @IsString()
  @MaxLength(12_000)
  supplementalMaterials?: string;
}
