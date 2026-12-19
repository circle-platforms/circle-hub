---
name: html-format
description: Read and parse generic HTML documents into block boxes, canonical block or link selectors, and verbatim source quotations without assigning business roles. Triggers on Chinese phrases like “解析 HTML 文档结构”, “按块选择器定位 HTML 片段”, or “提取 HTML 原文引文”.
---

# HTML 格式读取

提供通用 HTML 文档块盒结构、块选择器（`b/<k>`, `b/<a>-<b>`）、链接选择器（`a/<k>`）与原文引文，不承担工作角色判断。由管理员安装；工作包声明依赖并在运行中锁定包摘要。格式不成立返回结构化解析失败，不猜测、不分类正文。
