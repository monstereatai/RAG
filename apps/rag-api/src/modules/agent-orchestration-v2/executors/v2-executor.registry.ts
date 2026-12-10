import { Injectable } from '@nestjs/common';
import type {
  V2Executor,
  V2ExecutorId,
} from '../contracts/orchestration-v2.types';
import { V2CodingTaskExecutor } from './v2-coding-task.executor';
import { V2LoopExecutor } from './v2-loop.executor';
import { V2RagExecutor } from './v2-rag.executor';
import { V2WorkflowExecutor } from './v2-workflow.executor';

@Injectable()
export class V2ExecutorRegistryService {
  private readonly executors: Map<V2ExecutorId, V2Executor>;

  constructor(
    rag: V2RagExecutor,
    loop: V2LoopExecutor,
    workflow: V2WorkflowExecutor,
    codingTask: V2CodingTaskExecutor,
  ) {
    this.executors = new Map<V2ExecutorId, V2Executor>([
      [rag.id, rag],
      [loop.id, loop],
      [workflow.id, workflow],
      [codingTask.id, codingTask],
    ]);
  }

  get(id: V2ExecutorId): V2Executor {
    const executor = this.executors.get(id);
    if (!executor) {
      throw new Error(`V2 executor not registered: ${id}`);
    }
    return executor;
  }

  capabilities() {
    return [...this.executors.values()].map((executor) => ({
      id: executor.id,
      capabilities: executor.capabilities,
    }));
  }
}
