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

## N09.05 已验收（本机 macOS 调试，2026-11-30）

主人确认：本地调试不要求生产签名/公证证书。

```bash
node apps/rag-api/scripts/n09-local-os-acceptance.mjs
```

证据：`evidence/n09-local-os-acceptance.json`  
步骤：ditto 安装 `Harness Dev.app` → Electron 44.7 `ELECTRON_RUN_AS_NODE` 运行时 → 损坏二进制 ENOEXEC 失败 → 更新/回滚/签名契约 vitest **69 passed / 1 skipped**。  
说明：Launch Services `open` 对 shell 包装 Dev.app 可能失败；本机以 Mach-O Electron 运行时验收。不宣称 Apple 公证发版。
