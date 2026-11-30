# 第6章全量发布验收

执行时间：2026-11-30T12:30:45.663Z → 2026-11-30T12:31:10.015Z

汇总：passed **16** / failed **0** / blocked **2**（共 18；原生桌面已按本机 N09.05 调试验收关闭）

| 场景 | 状态 | 说明 |
| --- | --- | --- |
| 普通问答 | passed | exit 0 (3149ms) |
| 工作台布局 | passed | exit 0 (3000ms) |
| 文件与任务 | passed | exit 0 (2542ms) |
| 数字员工 | passed | exit 0 (1726ms) |
| 一个总群 | passed | exit 0 (883ms) |
| 电商录入与分析 | passed | exit 0 (848ms) |
| 数据分析 | passed | exit 0 (749ms) |
| 产研项目 | passed | exit 0 (859ms) |
| 智能运维 | passed | exit 0 (754ms) |
| 钉钉 | blocked | 出站 live markdown+actionCard 已投递成功（errcode=0）；入站 ClientId/Secret 缺失，真实群 @ 路由仍 blocked；fixture 契约已通过 |
| 企业微信 | blocked | WeCom Token/AESKey or Corp credentials missing；fixture/unit contracts passed; live acceptance blocked |
| 跨渠道 | passed | exit 0 (1096ms) |
| 安全 | passed | exit 0 (2592ms) |
| 长任务 | passed | exit 0 (1076ms) |
| 主动执行 | passed | exit 0 (1152ms) |
| 记忆与 Skills | passed | exit 0 (1144ms) |
| 原生桌面 | passed | N09.05 local macOS acceptance（ditto install + Electron runtime + corrupt failure + 69 update contracts）；主人豁免生产公证；见 evidence/n09-local-os-acceptance.json |
| 工程质量 | passed | exit 0 (888ms) |

机器可读报告：`plan/enterprise-agent-workspace/evidence/chapter6-release-acceptance.json`

规则：blocked / 未运行不得记为通过。
