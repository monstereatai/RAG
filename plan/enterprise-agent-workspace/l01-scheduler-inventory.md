# L01 定时任务盘点

**复用**：

- `apps/rag-api/src/modules/jobs/jobs.service.ts` — cron/every/at CRUD + SchedulerRegistry
- `apps/rag-api/src/modules/jobs/scheduled-job-queue.service.ts` — BullMQ + timezone upsert
- `analytics-subscription.policy.ts` — IANA TZ + DST next-run

**新增契约**：`scheduled-job-policy.ts` — 显式 timezone、触发键去重、暂停/撤销后不触发、权限门禁。

**验收**：`batch5-contracts.spec.ts` L01 用例。
