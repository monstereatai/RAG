import { Injectable } from '@nestjs/common';
import {
  RuntimeAdapterError,
  type RuntimeAdapter,
  type RuntimeCancelInput,
  type RuntimeCapabilities,
  type RuntimeCapabilityKey,
  type RuntimeDegradationInfo,
  type RuntimeExecutionResult,
  type RuntimeExecutorId,
  type RuntimeResumeInput,
  type RuntimeStartInput,
  type RuntimeStatusInput,
} from './runtime-adapter.contract';
import { RagRuntimeAdapter } from './rag-runtime.adapter';
import { LoopRuntimeAdapter } from './loop-runtime.adapter';
import { WorkflowRuntimeAdapter } from './workflow-runtime.adapter';
import { CodingTaskRuntimeAdapter } from './coding-task-runtime.adapter';

export interface RuntimeSelectionResult {
  adapter: RuntimeAdapter;
  degraded?: RuntimeDegradationInfo;
}

const DEFAULT_EXECUTOR_ORDER: RuntimeExecutorId[] = [
  'rag',
  'loop',
  'workflow',
  'coding_task',
];

@Injectable()
export class RuntimeAdapterRegistryService {
  private readonly adapters: Map<RuntimeExecutorId, RuntimeAdapter>;

  constructor(
    rag: RagRuntimeAdapter,
    loop: LoopRuntimeAdapter,
    workflow: WorkflowRuntimeAdapter,
    codingTask: CodingTaskRuntimeAdapter,
  ) {
    this.adapters = new Map<RuntimeExecutorId, RuntimeAdapter>([
      [rag.id, rag],
      [loop.id, loop],
      [workflow.id, workflow],
      [codingTask.id, codingTask],
    ]);
  }

  listCapabilities(): Array<{
    id: RuntimeExecutorId;
    capabilities: RuntimeCapabilities;
  }> {
    return DEFAULT_EXECUTOR_ORDER.flatMap((id) => {
      const adapter = this.adapters.get(id);
      return adapter
        ? [{ id: adapter.id, capabilities: adapter.capabilities }]
        : [];
    });
  }

  getAdapter(id: RuntimeExecutorId): RuntimeAdapter {
    const adapter = this.adapters.get(id);
    if (!adapter) {
      throw new RuntimeAdapterError(
        'EXECUTOR_NOT_FOUND',
        `Unknown runtime executor: ${id}`,
        id,
      );
    }
    return adapter;
  }

  selectExecutor(options: {
    requiredCapabilities?: RuntimeCapabilityKey[];
    preferredExecutor?: RuntimeExecutorId;
    allowDegradation?: boolean;
  }): RuntimeSelectionResult {
    const required = [...new Set(options.requiredCapabilities ?? [])];
    if (options.preferredExecutor) {
      const preferred = this.getAdapter(options.preferredExecutor);
      const missing = this.missingCapabilities(preferred, required);
      if (missing.length === 0) {
        return { adapter: preferred };
      }
      if (!options.allowDegradation) {
        throw new RuntimeAdapterError(
          'UNSUPPORTED_CAPABILITY',
          `Executor ${preferred.id} does not support required capabilities: ${missing.join(', ')}`,
          preferred.id,
          { requestedCapabilities: required, missingCapabilities: missing },
        );
      }
      return {
        adapter: preferred,
        degraded: {
          requestedCapabilities: required,
          missingCapabilities: missing,
          reason: `Preferred executor ${preferred.id} lacks capabilities: ${missing.join(', ')}`,
        },
      };
    }

    const ordered = DEFAULT_EXECUTOR_ORDER.map((id) =>
      this.adapters.get(id),
    ).filter((adapter): adapter is RuntimeAdapter => Boolean(adapter));
    const exactMatch = ordered.find(
      (adapter) => this.missingCapabilities(adapter, required).length === 0,
    );
    if (exactMatch) {
      return { adapter: exactMatch };
    }

    if (!options.allowDegradation) {
      throw new RuntimeAdapterError(
        'UNSUPPORTED_CAPABILITY',
        `No executor supports all required capabilities: ${required.join(', ')}`,
        undefined,
        { requestedCapabilities: required },
      );
    }

    let bestAdapter = ordered[0];
    let bestMissing = this.missingCapabilities(bestAdapter, required);
    for (const candidate of ordered.slice(1)) {
      const missing = this.missingCapabilities(candidate, required);
      if (missing.length < bestMissing.length) {
        bestAdapter = candidate;
        bestMissing = missing;
      }
    }
    return {
      adapter: bestAdapter,
      degraded: {
        requestedCapabilities: required,
        missingCapabilities: bestMissing,
        reason: `Degraded to ${bestAdapter.id}; unsupported capabilities: ${bestMissing.join(', ')}`,
      },
    };
  }

  async start(input: RuntimeStartInput): Promise<RuntimeExecutionResult> {
    const selection = this.selectExecutor({
      requiredCapabilities: input.requiredCapabilities,
      preferredExecutor: input.preferredExecutor,
      allowDegradation: input.allowDegradation,
    });
    const result = await selection.adapter.start(input);
    return selection.degraded
      ? { ...result, degraded: selection.degraded }
      : result;
  }

  async status(
    executor: RuntimeExecutorId,
    input: RuntimeStatusInput,
  ): Promise<RuntimeExecutionResult> {
    return this.getAdapter(executor).status(input);
  }

  async cancel(
    executor: RuntimeExecutorId,
    input: RuntimeCancelInput,
  ): Promise<RuntimeExecutionResult> {
    return this.getAdapter(executor).cancel(input);
  }

  async resume(
    executor: RuntimeExecutorId,
    input: RuntimeResumeInput,
  ): Promise<RuntimeExecutionResult> {
    return this.getAdapter(executor).resume(input);
  }

  private missingCapabilities(
    adapter: RuntimeAdapter,
    required: RuntimeCapabilityKey[],
  ): RuntimeCapabilityKey[] {
    return required.filter((cap) => !adapter.capabilities[cap]);
  }
}
