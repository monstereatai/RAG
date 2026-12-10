import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  PlannedTask,
  V2RunRecord,
} from '../contracts/orchestration-v2.types';
import type { V2EvaluationResult } from './evaluator.service';

@Injectable()
export class V2TargetedReplannerService {
  createPatch(
    run: V2RunRecord,
    evaluation: V2EvaluationResult,
  ): {
    basePlanVersion: number;
    reason: string;
    addTasks: PlannedTask[];
  } | null {
    if (
      !run.allowDynamicReplanning ||
      run.budget.used.replans >= run.budget.limits.maxReplans
    )
      return null;
    if (
      evaluation.suggestedAction !== 'replan' ||
      evaluation.missingCriteria.length === 0
    )
      return null;

    const taskId = `replan_${run.budget.used.replans + 1}_${randomUUID().slice(0, 8)}`;
    const completedTaskIds = Object.values(run.taskStates)
      .filter((state) => state.task.status === 'completed')
      .map((state) => state.task.taskId);
    const retrievalGap = evaluation.attribution === 'retrieval_miss';
    const insufficientRetrievalTask = retrievalGap
      ? run.plan.tasks.find((candidate) => {
          if (candidate.executor !== 'rag_v2') return false;
          const state = run.taskStates[candidate.taskId];
          const artifact = state?.artifactId
            ? run.artifacts[state.artifactId]
            : undefined;
          return (
            state?.task.status === 'completed' &&
            asRecord(artifact?.content).retrievalSufficient === false
          );
        })
      : undefined;
    const gap = evaluation.missingCriteria.join('；').slice(0, 3_500);
    const task: PlannedTask = {
      taskId,
      taskType: retrievalGap ? 'research_gap' : 'analysis_revision',
      executor: retrievalGap ? 'rag_v2' : 'loop',
      objective: retrievalGap
        ? `针对评估缺口补充本地证据：${gap}`.slice(0, 7_500)
        : `根据评估缺口修订交付：${gap}`.slice(0, 7_500),
      dependsOn: retrievalGap
        ? insufficientRetrievalTask
          ? [insufficientRetrievalTask.taskId]
          : []
        : completedTaskIds,
      workerMode: retrievalGap ? 'direct' : 'react',
      inputRefs: retrievalGap ? [] : completedTaskIds,
      input: retrievalGap
        ? { query: `${run.plan.objective}\n需要补足：${gap}`.slice(0, 9_500) }
        : {
            prompt: `${run.plan.objective}\n已完成产物需补足：${gap}`.slice(
              0,
              7_500,
            ),
            allowedTools: [],
          },
      outputSchema: { type: 'object', required: ['summary'] },
      retryPolicy: { maxRetries: 0, retryableErrors: [] },
      approvalPolicy: { required: false },
      status: 'pending',
    };
    return {
      basePlanVersion: run.plan.planVersion,
      reason: evaluation.missingCriteria.join('; ').slice(0, 1_000),
      addTasks: [task],
    };
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
