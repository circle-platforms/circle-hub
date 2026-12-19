---
name: adoc-format
description: Walk AsciiDoc book directories at a pinned SVN revision and list every child directory and adoc source file using the product pack's declared layout, without parsing body text or guessing product naming rules. Triggers on Chinese phrases like “遍历 adoc 手册目录”, “按固定修订号列出 AsciiDoc 书籍来源”, or “检查手册目录布局”.
---

# AsciiDoc 格式目录读取

按同一 SVN 修订号遍历 AsciiDoc 书籍目录：每本书是其主文件所在的目录，整组读全，不截断、不拆批，列出全部子目录清单与 adoc 文件来源。版本线的目录写法由产品包在 `layout` 里声明，不按产品命名规则猜测。不注册解析器，不解析 adoc 正文，不承担工作角色判断。
