# H05.03 硬磁盘配额（残余增强）手册

**H05.03 状态**：verified（租户隔离 / 网络 / CPU·RAM / soft `du` / TTL / 权限）。  
**本手册**：仅覆盖 overlay2 下硬磁盘（StorageOpt / XFS project quota）残余增强；**不得**用 soft 冒充硬配额。

## 已具备（软门禁，已计入 H05.03）

- `assertSoftDiskBudget` / `smoke-sandbox-disk-quota.mjs`
- CPU/RAM/cgroup、ZIP soft 限、预览票据

## 主人同意并恢复 Docker 后执行（硬配额残余）

1. 启动 Docker Desktop，确认 `docker info` 成功（未经同意不新启 compose 服务）。
2. 确认存储驱动与配额能力：

```bash
docker info | rg -i 'storage driver|Backing Filesystem|overlay'
```

3. 若为 `overlay2` 且无 XFS project quota / StorageOpt 支持：  
   **不得**宣称硬磁盘配额已验；保留 soft 门禁即可，H05.03 不因硬配额回退为 blocked。
4. 若环境支持（例如本地 XFS + `pquota`，或显式 StorageOpt）：

```bash
# 示例：按现有 compose/sandbox 服务名调整
cd infra/docker && docker compose ps
cd apps/rag-api && node scripts/smoke-sandbox-disk-quota.mjs
```

5. smoke 输出需显式区分：
   - `soft_du_budget=ok`
   - `hard_disk_quota=ok`（仅当容器内写入被内核/存储层拒绝时）

6. 将命令输出与日期归档到 `verification.md#sandbox-限额与票据`，再把 H05.03 → verified。
