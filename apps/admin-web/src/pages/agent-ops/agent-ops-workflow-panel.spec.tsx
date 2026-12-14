import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AgentRunSummaryCard } from './AgentRunSummaryCard';
import { previewProductionWorkflow } from './agent-ops-workflow-panel';
import type { AgentRunSummary } from './service';

describe('production workflow launch preview', () => {
  const roles = ['product', 'design', 'backend', 'frontend'] as const;

  it('shows the same hierarchical dependency layers as the backend', () => {
    const preview = previewProductionWorkflow(
      [...roles],
      'hierarchical',
      'auto',
      [],
      'high',
    );
    expect(preview.batches).toEqual([
      ['product'],
      ['design', 'backend'],
      ['frontend'],
    ]);
    expect(preview.approval).toContain('生成失败或证据不足时暂停');
  });

  it('shows the configured manual approval conditions', () => {
    const preview = previewProductionWorkflow(
      [...roles],
      'sequential',
      'risk_based',
      ['design'],
      'medium',
    );
    expect(preview.batches).toEqual(roles.map((role) => [role]));
    expect(preview.approval).toContain('中、高风险岗位需人工审批');
    expect(preview.approval).toContain('指定岗位：设计');
  });
});

describe('Agent run cost summary', () => {
  const summary: AgentRunSummary = {
    scanned: 3,
    statusCounts: { completed: 2, failed: 1 },
    successRate: 2 / 3,
    failureRate: 1 / 3,
    totalCostUsd: 0.125,
    totalV2ChildTokens: 1200,
    costRecordedRuns: 2,
    totalToolCalls: 5,
    totalRetries: 1,
    budgetExceededRuns: 0,
  };

  it('labels token-priced cost as an estimate and reports its coverage', () => {
    render(
      <AgentRunSummaryCard
        summary={summary}
        costDisplay="$0.1250"
        onRefresh={() => undefined}
      />,
    );

    expect(screen.getByText('估算成本（USD）')).toBeTruthy();
    expect(screen.getByText('$0.1250')).toBeTruthy();
    expect(screen.getByText('有成本估算的运行')).toBeTruthy();
    expect(
      screen.getByText(
        '成本按 Token 用量和当前单价配置估算，不等同供应商账单。',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('note')).toBeTruthy();
  });

  it('shows unrecorded cost and zero coverage when no non-zero estimate exists', () => {
    render(
      <AgentRunSummaryCard
        summary={{ ...summary, totalCostUsd: 0, costRecordedRuns: 0 }}
        costDisplay="未记录"
        onRefresh={() => undefined}
      />,
    );

    expect(screen.getByText('未记录')).toBeTruthy();
    const coverage = screen
      .getByText('有成本估算的运行')
      .closest('.ant-descriptions-item');
    expect(coverage).not.toBeNull();
    expect(within(coverage as HTMLElement).getByText('0')).toBeTruthy();
  });
});
