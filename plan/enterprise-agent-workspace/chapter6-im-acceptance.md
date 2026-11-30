# 第6章 IM 场景验收（子集）

执行时间：2026-11-30T14:21:20.563Z → 2026-11-30T14:21:25.749Z

汇总：passed **0** / failed **0** / blocked **2**（共 2）

| 场景 | 状态 | 说明 |
| --- | --- | --- |
| 钉钉 | blocked | outbound webhook present; inbound ClientId/Secret missing — live @ group blocked；fixture/unit contracts passed; live acceptance blocked |
| 企业微信 | blocked | WECOM_BOT_* present; live aibot smoke not passed (npm run smoke:wecom:aibot)；fixture/unit contracts passed; live acceptance blocked |

机器可读报告：`plan/enterprise-agent-workspace/evidence/chapter6-im-acceptance.json`

规则：blocked / 未运行不得记为通过。
