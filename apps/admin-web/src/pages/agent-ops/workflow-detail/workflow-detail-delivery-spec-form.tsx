import { Alert, Button, Input, Select } from 'antd';
import React from 'react';
import type { WorkflowDeliveryController } from './workflow-detail-delivery-controller';
import type {
  DeliverySource,
  DeliverySpec,
} from './workflow-detail-delivery-service';

const fieldLabelStyle: React.CSSProperties = {
  display: 'block',
  color: '#475467',
  fontSize: 12,
  marginBottom: 4,
};

const parseList = (value: string) =>
  Array.from(
    new Set(
      value
        .split(/[\n,，]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );

interface SpecDraft {
  baseCommit: string;
  role: '' | 'frontend' | 'backend';
  sourceKind: '' | 'repository' | 'artifact';
  provider: '' | 'github' | 'gitee' | 'gitlab';
  repositoryId: string;
  artifactId: string;
  acceptanceIds: string;
  writePaths: string;
  requiredChecks: string[];
}

const specDraftFrom = (spec: DeliverySpec | null): SpecDraft => {
  const source = spec?.source;
  return {
    baseCommit: spec?.baseCommit ?? '',
    role: spec?.executorRole ?? '',
    sourceKind: source?.kind ?? '',
    provider: source?.kind === 'repository' ? source.provider : '',
    repositoryId: source?.kind === 'repository' ? source.repositoryId : '',
    artifactId: source?.kind === 'artifact' ? source.artifactId : '',
    acceptanceIds: (spec?.acceptanceIds ?? []).join('\n'),
    writePaths: (spec?.writePaths ?? []).join('\n'),
    requiredChecks: spec?.requiredChecks ?? ['lint', 'test', 'build'],
  };
};

export function DeliverySpecForm({
  controller,
}: {
  controller: WorkflowDeliveryController;
}) {
  const spec = controller.delivery?.spec ?? null;
  const availableAcceptanceIds =
    controller.delivery?.availableAcceptanceIds ?? [];
  const availableRoles = controller.delivery?.availableRoles ?? [];
  const [draft, setDraft] = React.useState<SpecDraft>(() =>
    specDraftFrom(spec),
  );
  const [formError, setFormError] = React.useState('');

  React.useEffect(() => {
    setDraft((current) => {
      const next = specDraftFrom(spec);
      if (
        !spec &&
        !current.acceptanceIds.trim() &&
        availableAcceptanceIds.length
      ) {
        next.acceptanceIds = availableAcceptanceIds.join('\n');
      }
      if (!spec && !next.role && availableRoles.length) {
        next.role = availableRoles[0];
      }
      return next;
    });
    setFormError('');
  }, [
    spec?.digest,
    controller.delivery?.threadId,
    availableAcceptanceIds.join('|'),
    availableRoles.join('|'),
  ]);

  const update = <K extends keyof SpecDraft>(key: K, value: SpecDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const submit = async () => {
    setFormError('');
    const repositoryId = draft.repositoryId.trim();
    const artifactId = draft.artifactId.trim();
    const effectiveBaseCommit =
      draft.baseCommit.trim() ||
      (draft.sourceKind === 'artifact' ? artifactId : '');
    const acceptanceIds = parseList(draft.acceptanceIds);
    const writePaths = parseList(draft.writePaths);
    const requiredChecks = Array.from(
      new Set(
        draft.requiredChecks.map((value) => value.trim()).filter(Boolean),
      ),
    );
    let source: DeliverySource | null = null;
    if (draft.sourceKind === 'repository') {
      if (draft.provider && repositoryId) {
        source = {
          kind: 'repository',
          provider: draft.provider,
          repositoryId,
        };
      }
    } else if (draft.sourceKind === 'artifact' && artifactId) {
      source = { kind: 'artifact', artifactId };
    }
    if (!effectiveBaseCommit) {
      setFormError('请填写 Base Commit；artifact 来源可填写 artifactId。');
      return;
    }
    if (!acceptanceIds.length || !writePaths.length || !requiredChecks.length) {
      setFormError('请完整填写验收 ID、允许写入路径和必测项。');
      return;
    }
    if (!source) {
      setFormError('请选择来源类型并填写对应的仓库 ID 或产物 ID。');
      return;
    }
    if (!draft.role) {
      setFormError('请选择执行岗位（前端或后端）。');
      return;
    }
    const ok = await controller.proposeSpec({
      baseCommit: effectiveBaseCommit,
      acceptanceIds,
      writePaths,
      requiredChecks,
      source,
      role: draft.role,
    });
    if (ok) setFormError('');
  };

  return (
    <div
      style={{
        marginTop: 14,
        padding: 14,
        border: '1px dashed #d0d5dd',
        borderRadius: 8,
        background: '#fff',
      }}
    >
      <strong>提交 / 修改 Change Spec</strong>
      <p style={{ color: '#667085', margin: '6px 0 12px' }}>
        锁定基线、验收项、允许写入路径和必测项；提交后仍需人工审批
        Spec，才可启动隔离编码。
      </p>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: 10,
        }}
      >
        <div>
          <span style={fieldLabelStyle}>Base Commit</span>
          <Input
            aria-label="Base Commit"
            value={draft.baseCommit}
            placeholder="完整 Git commit SHA；artifact 来源可留空并使用 artifactId"
            disabled={controller.actionBusy}
            onChange={(event) => update('baseCommit', event.target.value)}
          />
        </div>
        <div>
          <span style={fieldLabelStyle}>来源类型</span>
          <Select
            aria-label="来源类型"
            value={draft.sourceKind || undefined}
            placeholder="选择来源类型"
            style={{ width: '100%' }}
            disabled={controller.actionBusy}
            options={[
              { value: 'repository', label: '代码仓库' },
              { value: 'artifact', label: '代码产物 ZIP' },
            ]}
            onChange={(value) =>
              update('sourceKind', value as SpecDraft['sourceKind'])
            }
          />
        </div>
        <div>
          <span style={fieldLabelStyle}>执行岗位</span>
          <Select
            aria-label="执行岗位"
            value={draft.role || undefined}
            placeholder="选择本次编码岗位"
            style={{ width: '100%' }}
            disabled={controller.actionBusy}
            options={[
              ...(availableRoles.includes('frontend') ||
              availableRoles.length === 0
                ? [{ value: 'frontend', label: '前端工程师' }]
                : []),
              ...(availableRoles.includes('backend') ||
              availableRoles.length === 0
                ? [{ value: 'backend', label: '后端工程师' }]
                : []),
            ]}
            onChange={(value) => update('role', value as SpecDraft['role'])}
          />
        </div>
        {draft.sourceKind === 'repository' && (
          <>
            <div>
              <span style={fieldLabelStyle}>代码仓库类型</span>
              <Select
                aria-label="代码仓库类型"
                value={draft.provider || undefined}
                placeholder="选择代码仓库类型"
                style={{ width: '100%' }}
                disabled={controller.actionBusy}
                options={[
                  { value: 'github', label: 'GitHub' },
                  { value: 'gitee', label: 'Gitee' },
                  { value: 'gitlab', label: 'GitLab' },
                ]}
                onChange={(value) =>
                  update('provider', value as SpecDraft['provider'])
                }
              />
            </div>
            <div>
              <span style={fieldLabelStyle}>仓库 ID</span>
              <Input
                aria-label="仓库 ID"
                value={draft.repositoryId}
                placeholder="代码仓库 ID"
                disabled={controller.actionBusy}
                onChange={(event) => update('repositoryId', event.target.value)}
              />
            </div>
          </>
        )}
        {draft.sourceKind === 'artifact' && (
          <div>
            <span style={fieldLabelStyle}>产物 ID</span>
            <Input
              aria-label="产物 ID"
              value={draft.artifactId}
              placeholder="已审批工作流产物 ID"
              disabled={controller.actionBusy}
              onChange={(event) => update('artifactId', event.target.value)}
            />
          </div>
        )}
      </div>
      <div style={{ marginTop: 10 }}>
        <span style={fieldLabelStyle}>验收 ID（逗号或换行分隔）</span>
        <Input.TextArea
          aria-label="验收 ID"
          rows={2}
          value={draft.acceptanceIds}
          placeholder="AC-01"
          disabled={controller.actionBusy}
          onChange={(event) => update('acceptanceIds', event.target.value)}
        />
        {availableAcceptanceIds.length > 0 && (
          <div style={{ color: '#667085', fontSize: 12, marginTop: 4 }}>
            已审批验收 Schema 中的可用 ID：
            {availableAcceptanceIds.join('、')}
          </div>
        )}
      </div>
      <div style={{ marginTop: 10 }}>
        <span style={fieldLabelStyle}>允许写入路径（逗号或换行分隔）</span>
        <Input.TextArea
          aria-label="允许写入路径"
          rows={2}
          value={draft.writePaths}
          placeholder="src"
          disabled={controller.actionBusy}
          onChange={(event) => update('writePaths', event.target.value)}
        />
      </div>
      <div style={{ marginTop: 10 }}>
        <span style={fieldLabelStyle}>必测项</span>
        <Select
          aria-label="必测项"
          mode="multiple"
          value={draft.requiredChecks}
          style={{ width: '100%' }}
          disabled={controller.actionBusy}
          options={[
            { value: 'lint', label: 'lint' },
            { value: 'test', label: 'test' },
            { value: 'build', label: 'build' },
          ]}
          onChange={(values) => update('requiredChecks', values)}
        />
      </div>
      {formError && (
        <Alert
          type="warning"
          showIcon
          title={formError}
          style={{ marginTop: 10 }}
        />
      )}
      <Button
        type="primary"
        aria-label="提交 Change Spec"
        loading={controller.actionBusy}
        disabled={controller.actionBusy}
        onClick={() => void submit()}
        style={{ marginTop: 12 }}
      >
        提交 Change Spec
      </Button>
    </div>
  );
}
