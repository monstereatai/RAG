import { Inject, Injectable } from '@nestjs/common';
import {
  RAG_QUERY_CAPABILITY,
  type RagQueryCapability,
} from '../../../rag/contracts/rag-capabilities';
import type {
  V2Executor,
  V2ExecutorInput,
  V2ExecutorResult,
} from '../contracts/orchestration-v2.types';

@Injectable()
export class V2RagExecutor implements V2Executor {
  readonly id = 'rag_v2' as const;
  readonly capabilities = ['retrieval', 'grounded_answer', 'citations'];

  constructor(
    @Inject(RAG_QUERY_CAPABILITY) private readonly rag: RagQueryCapability,
  ) {}

  async execute(input: V2ExecutorInput): Promise<V2ExecutorResult> {
    const query =
      typeof input.task.input.query === 'string'
        ? input.task.input.query
        : input.task.objective;
    const answer = await this.rag.answer(
      query,
      [],
      input.actor.userId,
      [],
      undefined,
      {
        signal: input.signal,
        tenantId: input.actor.tenantId,
        roles: input.actor.roles,
        departmentIds: input.actor.departmentIds,
        runtimeRunId: input.run.runId,
        knowledgeOnly: true,
      },
    );
    await input.onEvent('task.completed', input.task.taskId, {
      executor: this.id,
      referenceCount: answer.references.length,
      retrievalSufficient: answer.retrievalSufficient ?? null,
    });
    return {
      status: 'completed',
      artifactType: 'rag_answer',
      content: {
        summary: answer.answer,
        references: answer.references,
        retrievalSufficient: answer.retrievalSufficient ?? false,
        retrievalReason: answer.retrievalReason ?? null,
      },
      sourceRefs: answer.references.map((reference) => reference.id),
    };
  }
}
