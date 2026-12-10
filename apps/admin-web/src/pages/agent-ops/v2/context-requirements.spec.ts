import { describe, expect, it } from 'vitest';
import { getV2ContextRequirements } from './context-requirements';

describe('V2 task context requirements', () => {
  it('requires a project ID for Workflow plans', () => {
    expect(getV2ContextRequirements('workflow')).toEqual({
      projectId: true,
      artifactId: false,
    });
  });

  it('requires an artifact ID for Coding Task plans', () => {
    expect(getV2ContextRequirements('coding_task')).toEqual({
      projectId: false,
      artifactId: true,
    });
  });

  it('requires a project ID when auto routing detects a workflow request', () => {
    expect(
      getV2ContextRequirements(undefined, '发起需求评审流程'),
    ).toMatchObject({ projectId: true });
  });

  it('requires a project ID for a selected Super-Agent and workflow combination', () => {
    expect(
      getV2ContextRequirements('multi_agent', '对比抽奖方案后发起需求评审流程'),
    ).toMatchObject({ projectId: true });
  });

  it('keeps context optional for normal questions and auto routing', () => {
    expect(getV2ContextRequirements(undefined)).toEqual({
      projectId: false,
      artifactId: false,
    });
    expect(getV2ContextRequirements('multi_agent')).toEqual({
      projectId: false,
      artifactId: false,
    });
  });
});
