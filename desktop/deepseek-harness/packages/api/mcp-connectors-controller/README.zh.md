---
description: "桌面端 Host MCP Streamable HTTP 连接器服务，凭据保存在 Host。"
kind: "package-reference"
---

# @deepseek-ai/dsh-api-mcp-connectors-controller

[English](README.md) | 中文

## 概述

本控制器管理桌面端 Profile 的 MCP 连接器定义，启动和停止 MCP 客户端 Fiber，并通过 mcpConnectors Remote 命名空间返回脱敏状态和工具目录。Bearer 令牌由 Host 凭据提供方解析和保存，Remote 响应不会包含令牌值。

## 使用本包

在 Desktop Profile 挂载一个 @deepseek-ai/dsh-api-mcp-connectors-controller 条目，并配置 connectors 数组。每项包含稳定的小写 ID、显示名称、Streamable HTTP 地址、requiresBearer 和 enabled。远程地址必须使用 HTTPS；仅本机回环地址允许使用普通 HTTP。配置中禁止 URL 凭据、查询字符串和片段，令牌只保存在凭据提供方。

控制器为每个启用的连接器挂载一个 @deepseek-ai/dsh-mcp-client Fiber。MCP 客户端负责协议发现和自动重连，工具会进入普通工具注册表。浏览器页面通过 mcpConnectors/list 和 mcpConnectors/reconnect 读取状态和重连；令牌只能通过既有凭据 Remote 写入或清除。

## 理解实现

McpConnectorController 会在启动连接前校验连接器身份和地址传输安全。list 投影返回连接器元数据、凭据是否存在及是否可写、连接状态、重试次数和截断后的工具描述。投影刻意不包含解析出的凭据值或传输错误。

## 已知限制

- 页面支持 Streamable HTTP 和可选的 Bearer 令牌；暂不提供 Stdio、OAuth 流程或任意请求头。
- 远程地址必须使用 HTTPS；本机回环地址可使用 HTTP。
