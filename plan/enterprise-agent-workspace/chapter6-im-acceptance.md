# 第6章 IM 场景验收（子集）

执行时间：2026-11-30T15:19:53.929Z → 2026-11-30T15:19:59.992Z

原始执行汇总：passed **1** / failed **0** / blocked **1**（共 2）。2026-12-01 回执来源复核后有效结果为 **0 passed / 2 blocked**：企微 group-at 文件由 HTTP fixture 生成，不能证明真实 WebSocket 群 @。

| 场景 | 状态 | 说明 |
| --- | --- | --- |
| 钉钉 | blocked | outbound webhook present; inbound ClientId/Secret missing — live @ group blocked；fixture/unit contracts passed; live acceptance blocked |
| 企业微信 | blocked（来源复核） | subscribe smoke passed；当前 group-at receipt 是 HTTP fixture，真实群 @ / 回复未通过来源门禁 |

机器可读报告：`plan/enterprise-agent-workspace/evidence/chapter6-im-acceptance.json`

规则：blocked / 未运行不得记为通过。
