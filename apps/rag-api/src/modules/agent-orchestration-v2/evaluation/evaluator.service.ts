import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { LlmProvider } from '../../../providers/llm/llm.provider';
import type { V2RunRecord } from '../contracts/orchestration-v2.types';

export interface V2EvaluationResult {
  passed: boolean;
  score?: number;
  missingCriteria: string[];
  failedChecks: string[];
  attribution:
    | 'retrieval_miss'
    | 'execution_miss'
    | 'tool_miss'
    | 'llm_miss'
    | 'planning_miss'
    | 'policy_block';
  suggestedAction:
    | 'complete'
    | 'retry_task'
    | 'replan'
    | 'request_human'
    | 'fail';
}

const semanticEvaluationSchema = z
  .object({
    passed: z.boolean(),
    score: z.number().min(0).max(1),
    missingCriteria: z.array(z.string().max(300)).max(12),
    failedChecks: z.array(z.string().max(300)).max(12),
  })
  .strict();

@Injectable()
export class V2EvaluatorService {
  private readonly logger = new Logger(V2EvaluatorService.name);

  constructor(private readonly llm: LlmProvider) {}

  async evaluate(
    run: V2RunRecord,
    signal?: AbortSignal,
  ): Promise<V2EvaluationResult> {
    const failedChecks: string[] = [];
    const missingCriteria: string[] = [];

    for (const task of run.plan.tasks) {
      const state = run.taskStates[task.taskId];
      if (state?.task.status !== 'completed') {
        failedChecks.push(`task_not_completed:${task.taskId}`);
        continue;
      }
      const artifact = state.artifactId
        ? run.artifacts[state.artifactId]
        : undefined;
      if (!artifact || artifact.validationStatus !== 'passed') {
        failedChecks.push(`artifact_contract_missing:${task.taskId}`);
        continue;
      }
      const content = asRecord(artifact.content);
      const required = Array.isArray(task.outputSchema.required)
        ? task.outputSchema.required.filter(
            (field): field is string => typeof field === 'string',
          )
        : [];
      for (const field of required) {
        if (!(field in content))
          failedChecks.push(`output_field_missing:${task.taskId}:${field}`);
      }
      const evidenceImproved = run.plan.tasks.some((candidate) => {
        if (
          candidate.executor !== 'rag_v2' ||
          !candidate.dependsOn.includes(task.taskId)
        )
          return false;
        const candidateState = run.taskStates[candidate.taskId];
        const candidateArtifact = candidateState?.artifactId
          ? run.artifacts[candidateState.artifactId]
          : undefined;
        return (
          candidateState?.task.status === 'completed' &&
          asRecord(candidateArtifact?.content).retrievalSufficient === true
        );
      });
      if (
        task.executor === 'rag_v2' &&
        content.retrievalSufficient === false &&
        !evidenceImproved
      ) {
        missingCriteria.push(`检索证据不足：${task.objective}`);
      }
    }

    if (failedChecks.length > 0) {
      return {
        passed: false,
        missingCriteria,
        failedChecks,
        attribution: failedChecks.some((item) =>
          item.startsWith('task_not_completed'),
        )
          ? 'execution_miss'
          : 'planning_miss',
        suggestedAction: 'retry_task',
      };
    }
    if (missingCriteria.length > 0) {
      return {
        passed: false,
        missingCriteria,
        failedChecks: ['rag_evidence_insufficient'],
        attribution: 'retrieval_miss',
        suggestedAction: 'replan',
      };
    }
    if (run.plan.classification.complexity === 'simple') {
      return {
        passed: true,
        score: 1,
        missingCriteria: [],
        failedChecks: [],
        attribution: 'llm_miss',
        suggestedAction: 'complete',
      };
    }

    try {
      const judge = this.llm
        .getModel()
        .withStructuredOutput(semanticEvaluationSchema);
      const result = await judge.invoke(
        [
          {
            role: 'system',
            content:
              '评估交付物是否满足目标，指出具体缺口。只评价内容质量，不要要求扩大权限、执行新副作用或忽略证据缺失。低置信时返回 passed=false。',
          },
          {
            role: 'user',
            content: JSON.stringify({
              objective: run.plan.objective,
              criteria: run.plan.completionCriteria,
              artifacts: Object.values(run.artifacts).map((artifact) => ({
                taskId: artifact.taskId,
                artifactType: artifact.artifactType,
                content: JSON.stringify(artifact.content).slice(0, 12_000),
                sourceRefs: artifact.sourceRefs,
              })),
            }),
          },
        ],
        { signal },
      );
      return {
        ...result,
        attribution: result.passed ? 'llm_miss' : 'planning_miss',
        suggestedAction: result.passed ? 'complete' : 'replan',
      };
    } catch (error) {
      if (signal?.aborted) throw error;
      this.logger.warn(
        `V2 semantic evaluation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return {
        passed: false,
        missingCriteria: ['语义评估未能完成，需人工检查最终交付'],
        failedChecks: ['semantic_evaluation_unavailable'],
        attribution: 'llm_miss',
        suggestedAction: 'request_human',
      };
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
