# 项目长期记忆 — 企业级 RAG

## 目录约定

- `docs/` 是**正式文档树**（架构、PRD、计划、面试材料），改动受项目规范约束。
- `ds/` 是**个人分析目录**，用于存放对项目的架构/机制分析笔记，不参与正式文档门禁。
  - 约定对标 `/Users/monster/Documents/GitHub/code/deepseek-harness/ds/`：文件名用英文、正文用中文、一篇分析聚焦一个主题、只记录「当前状态 + 结论」不写变更历史、过时直接更新或删除。
  - 目前已有：`ds/rag-retrieval-layers.md`（检索链路 9 层 L0–L8 分层详解）。

## 归档习惯

- 用户习惯把跨项目的深度分析笔记收进各自的 `ds/` 目录，而不是散落在 `docs/` 或临时文件里。
- 分析要求：结论必须带 `文件:行号` 级代码证据，拒绝表面化功能总结。

## 安全约定

- 私钥 / 证书文件（如 `tencent.pem`）绝不进 git。`.gitignore` 已加 `*.pem` + `tencent.pem` 规则（约第 18–19 行）。
- `tencent.pem` 当前未被跟踪、不在历史中，属本地文件，保持本地使用即可。

## 生产部署（腾讯云 124.220.199.159）

- 服务器 Ubuntu 24.04，4C/3.6G，用户 ubuntu（密码登录 + 已装本地 ed25519 公钥免密）；Docker 29.10.1 + compose v5.8.0，已配腾讯/daocloud 镜像加速。
- 部署目录 `/home/ubuntu/rag-deploy/`，精简 compose `infra/docker/docker-compose.lite.yml`，环境文件 `.deploy.env`（600）。前端 http://124.220.199.159/ ，API 健康 /api/v1/health。
- 因内存受限，去掉了 ES（代码自动降级，RAG_ES_KNN_MODE=off）、Neo4j、Langfuse；保留 Milvus 全套（pgvector provider 未实现，工厂只支持 milvus，见 vector-store.provider.ts:31）。
- 部署踩坑与修复（重部署需保留）：lock 文件需隔离目录重新生成；Dockerfile 两阶段都不能 omit optional（@ast-grep/napi 原生 binding）；生产需要 RAG_SERVICE_TOKEN+32位 JWT_SECRET+对象存储必须 minio；milvus 需 MINIO_ACCESSKEYID/SECRETACCESSKEY；需手动建 query_logs 表（migration 缺陷）；新版 compose 的 pids_limit 冲突。
- 详细记录见服务器上 `/home/ubuntu/rag-deploy/DEPLOYED.md`。
