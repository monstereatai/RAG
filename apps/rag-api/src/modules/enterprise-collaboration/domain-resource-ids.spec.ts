import {
  WORKFLOW_LINK_ID_COLUMN,
  WORKFLOW_ROUTE,
  assertResourceIdShape,
  isWorkflowLinkType,
  resourceIdColumnFor,
} from './domain-resource-ids';

describe('domain resource ids', () => {
  it('uses threadId only for workflow links and keeps other resources on id', () => {
    expect(resourceIdColumnFor('workflow')).toBe(WORKFLOW_LINK_ID_COLUMN);
    expect(resourceIdColumnFor('run')).toBe('id');
    expect(resourceIdColumnFor('artifact')).toBe('id');
    expect(WORKFLOW_ROUTE).toBe('production_workflow');
    expect(isWorkflowLinkType('workflow')).toBe(true);
    expect(isWorkflowLinkType('thread')).toBe(false);
  });

  it('rejects empty, oversized, and whitespace-only resource ids', () => {
    expect(assertResourceIdShape('run', ' run-1 ')).toBe('run-1');
    expect(() => assertResourceIdShape('workflow', '')).toThrow(/1\.\.64/);
    expect(() => assertResourceIdShape('workflow', '   ')).toThrow(/1\.\.64/);
    expect(() => assertResourceIdShape('thread', 'x'.repeat(65))).toThrow(/1\.\.64/);
  });
});
