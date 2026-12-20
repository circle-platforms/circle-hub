---
name: adoc-format
description: Walk AsciiDoc book directories at a pinned SVN revision and list every child directory and adoc source file using the product pack's declared layout, without parsing body text or guessing product naming rules. Triggers on Chinese phrases like “遍历 adoc 手册目录”, “按固定修订号列出 AsciiDoc 书籍来源”, or “检查手册目录布局”.
---

# AsciiDoc directory read

Walk an AsciiDoc book directory at one SVN revision. Each book is the directory of its main file. Read the whole set, do not truncate it and do not split it into batches, and list every subdirectory and every adoc source. The product pack declares the version line's directory layout in `layout`. Do not guess from a product's naming rules. This pack registers no parser, does not parse adoc bodies, and does not judge a work role.
