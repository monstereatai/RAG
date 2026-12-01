# 第6章全量发布验收

执行时间：2026-11-30T16:21:06.481Z → 2026-11-30T16:22:55.866Z

原始执行汇总：passed **17** / failed **0** / blocked **1**（共 18）。2026-12-01 回执来源复核后有效结果为 **16 passed / 2 blocked**：企微 group-at 文件由 HTTP fixture 生成，不能证明真实 WebSocket 群 @。

| 场景 | 状态 | 说明 |
| --- | --- | --- |
| 普通问答 | passed | exit 0 (24042ms) |
| 工作台布局 | passed | exit 0 (10727ms) |
| 文件与任务 | passed | exit 0 (15863ms) |
| 数字员工 | passed | exit 0 (6848ms) |
| 一个总群 | passed | exit 0 (2432ms) |
| 电商录入与分析 | passed | exit 0 (2607ms) |
| 数据分析 | passed | exit 0 (4484ms) |
| 产研项目 | passed | exit 0 (2421ms) |
| 智能运维 | passed | exit 0 (1805ms) |
| 钉钉 | blocked | outbound webhook present; inbound ClientId/Secret missing — live @ group blocked；fixture/unit contracts passed; live acceptance blocked |
| 企业微信 | blocked（来源复核） | 原始执行记为 passed；当前 group-at receipt 是 HTTP fixture，真实群 @ / 回复未通过来源门禁 |
| 跨渠道 | passed | exit 0 (2030ms) |
| 安全 | passed | exit 0 (4402ms) |
| 长任务 | passed | exit 0 (4766ms) |
| 主动执行 | passed | exit 0 (1792ms) |
| 记忆与 Skills | passed | exit 0 (1847ms) |
| 原生桌面 | passed | exit 0 (13530ms) |
| 工程质量 | passed | exit 0 (2532ms) |

机器可读报告：`plan/enterprise-agent-workspace/evidence/chapter6-release-acceptance.json`

规则：blocked / 未运行不得记为通过。
