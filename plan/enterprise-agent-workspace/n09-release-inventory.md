# N09 客户端发布与更新盘点

**复用（desktop/deepseek-harness）**：`apps/desktop/src/update-*.ts`、`release.ts`、`mandatory-update-*`、打包/签名脚本与既有 `*update*` / `desktop-rollback` 单测。

**本仓契约**：`desktop-host-policy.ts` 覆盖本地配置/凭证不得在更新中明文外泄的约束。

## N09.02 已验收（契约层，2026-11-30）

命令（harness 根）：

```bash
pnpm exec vitest run \
  apps/desktop/tests/update-channel.spec.ts \
  apps/desktop/tests/desktop-rollback.spec.ts \
  apps/desktop/tests/mandatory-update-policy.spec.ts \
  apps/desktop/tests/primary-runtime-signing.spec.ts
```

结果：**62 passed / 1 skipped** — 覆盖可信更新通道校验、回滚、强制更新策略、签名拒绝/校验（无需签名硬件）。

## 仍阻塞

| ID | 条件 |
| --- | --- |
| N09.05 | 真实 OS 安装/升级/失败证据依赖签名证书与目标平台；缺失时标阻塞，不以 unsigned 冒充通过 |
