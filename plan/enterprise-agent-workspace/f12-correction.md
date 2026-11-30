# F12 纠错与回滚

| 子项 | 证据 |
| --- | --- |
| F12.01 版本查询与更正 | `applyAuthorizedCorrection` |
| F12.02 差异与冲突 | `diffRecordFields` / version_conflict |
| F12.03 独立补偿保留原 receipt | `requestCompensation` |
| F12.04 原因/操作者/新 receipt | correctionReceipt + reason |
| F12.05 测试 | `business-record-correction.spec.ts` |
