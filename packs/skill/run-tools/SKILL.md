---
name: run-tools
description: 工作流内嵌使用，不单独加载：客户端本地工具取运行导出、分文件提交，并共用指数退避、Retry-After 与端点断路器；不判断内容。
---

# 运行工具
围绕 Hub 运行与客户端外调提供共享内嵌模块：`hub-client`（下载运行、知识根与分文件提交）及 `http-resilience`（指数退避 Full Jitter、`Retry-After`、HTTP 状态分类、`EndpointCircuitBreaker` 与脱敏格式工具）。所有内容检查仍在 Hub，本包不判断内容。
