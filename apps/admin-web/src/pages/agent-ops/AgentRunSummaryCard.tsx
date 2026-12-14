import { ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Typography } from 'antd';
import type { AgentRunSummary } from './service';

export function AgentRunSummaryCard(props: {
  summary: AgentRunSummary | null;
  costDisplay: string;
  onRefresh: () => void;
}) {
  const { summary, costDisplay, onRefresh } = props;
  return (
    <Card
      title="Agent 运行质量汇总"
      size="small"
      style={{ marginBottom: 16 }}
      extra={
        <Button
          size="small"
          icon={<ReloadOutlined />}
          onClick={() => void onRefresh()}
        >
          刷新
        </Button>
      }
    >
      {summary ? (
        <>
          <Descriptions size="small" column={{ xs: 1, sm: 2, md: 4 }}>
            <Descriptions.Item label="成功率">
              {(summary.successRate * 100).toFixed(1)}%
            </Descriptions.Item>
            <Descriptions.Item label="失败率">
              {(summary.failureRate * 100).toFixed(1)}%
            </Descriptions.Item>
            <Descriptions.Item label="估算成本（USD）">
              {costDisplay}
            </Descriptions.Item>
            <Descriptions.Item label="有成本估算的运行">
              {summary.costRecordedRuns ?? 0}
            </Descriptions.Item>
            <Descriptions.Item label="V2 子 Agent Token 合计">
              {summary.totalV2ChildTokens?.toLocaleString() ?? '—'}
            </Descriptions.Item>
            <Descriptions.Item label="工具调用">
              {summary.totalToolCalls}
            </Descriptions.Item>
            <Descriptions.Item label="扫描运行">
              {summary.scanned}
            </Descriptions.Item>
            <Descriptions.Item label="重试次数">
              {summary.totalRetries}
            </Descriptions.Item>
            <Descriptions.Item label="需审批／预算超限">
              {summary.budgetExceededRuns}
            </Descriptions.Item>
            <Descriptions.Item label="步骤准确率">
              {((summary.stepAccuracy ?? 0) * 100).toFixed(1)}%
            </Descriptions.Item>
            <Descriptions.Item label="恢复成功率">
              {((summary.recoveryRate ?? 0) * 100).toFixed(1)}%
            </Descriptions.Item>
            <Descriptions.Item label="运行成功率">
              {(
                (summary.qualityLayers?.runSuccessRate ?? summary.successRate) *
                100
              ).toFixed(1)}
              %
            </Descriptions.Item>
            <Descriptions.Item label="工具成功率">
              {((summary.qualityLayers?.toolSuccessRate ?? 0) * 100).toFixed(1)}
              %
            </Descriptions.Item>
            <Descriptions.Item label="任务正确率">
              {(
                (summary.qualityLayers?.taskAccuracy ??
                  summary.stepAccuracy ??
                  0) * 100
              ).toFixed(1)}
              %
            </Descriptions.Item>
            <Descriptions.Item label="交付可用率">
              {((summary.qualityLayers?.deliveryReadyRate ?? 0) * 100).toFixed(
                1,
              )}
              %
            </Descriptions.Item>
          </Descriptions>
          <Typography.Text type="secondary" role="note">
            成本按 Token 用量和当前单价配置估算，不等同供应商账单。
          </Typography.Text>
        </>
      ) : (
        <Alert type="info" showIcon title="暂无运行汇总数据" />
      )}
    </Card>
  );
}
