# F14 数据质量与语义层

| 子项 | 证据 |
| --- | --- |
| F14.01 字段/指标字典 | `MetricDefinition` + `DEFAULT_BUSINESS_METRICS` |
| F14.02 来源/血缘/新鲜度 | lineage + `assertMetricFreshness` |
| F14.03 同名指标版本解析 | `resolveMetricByName` |
| F14.04 报告展示来源版本 | `describeMetricForReport` |
| F14.05 测试 | `business-semantic-layer.spec.ts` |
