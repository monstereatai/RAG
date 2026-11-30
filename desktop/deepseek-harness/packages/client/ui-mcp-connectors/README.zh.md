---
description: "桌面端 MCP 连接器设置页，可添加、查看、重连和移除 MCP 服务。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-mcp-connectors

[English](README.md) | 中文

## 概述

桌面端**插件**设置页新增 **MCP 连接器**入口，可添加 Streamable HTTP 地址、查看连接状态与服务工具，并支持启用、重连、轮换凭据和移除。只有当 Desktop Host 服务 mcp-connectors 且当前 Remote 授权可用时，页面才会注册。

## 凭据处理

页面通过 remote.credentials.set 将新输入的 Bearer 令牌发送一次，由 Host 在 MCP 传输中解析。配置文档只保存连接器元数据和是否需要 Bearer 认证。之后的读取只显示凭据是否已配置、是否可写；密码输入框始终为空。

远程地址必须使用 HTTPS。HTTP 仅允许本机回环地址；包含内嵌凭据、查询字符串或片段的地址会被拒绝。

## 理解实现

浏览器半侧绑定 mcp-connectors 配置表单，调用生成的 mcpConnectors Remote 方法，并把页面贡献到内置插件设置 slot。Host 控制器负责连接器生命周期及 MCP 客户端的自动重连。
