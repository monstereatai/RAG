# B21 组件拆分与性能（阶段性）

## B21.01 热点盘点

| 文件 | 行数 | 耦合 |
| --- | --- | --- |
| `qa-ops-view.tsx` | ~2100 | 渲染 + 搜索模态 + 附件条 + Bad Case + 转换工作流 |
| `qa-ops-controller.tsx` | ~1380 | 流式状态、附件、会话、TTS、产物 |

已拆出且可复用：`workbench/*` hooks/panels、`qa-ops-view-utils`、`qa-ops-role-presets`、`search-message-focus`。

## 本轮落地

- B21.02 增量：岗位目录/历史消息定位抽到独立模块，避免继续塞进巨型 view。
- B21.03/04：尚无长列表 profiling 证据 → **不**加虚拟列表（避免无证据优化）。
- B21.05：定向 vitest 回归；性能前后对比待有 profiling 证据后再记。

后续拆分优先：搜索模态、composer 配置条、消息列表。
