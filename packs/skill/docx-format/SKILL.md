---
name: docx-format
description: Read and parse DOCX (WordprocessingML) documents into body paragraphs, canonical paragraph selectors and paragraph fragments without assigning business roles. Triggers on Chinese phrases like “解析 DOCX 文档结构”, “按段落选择器定位 DOCX 片段”, or “提取 DOCX 原文引文”.
---

# DOCX format reader

Provides the verbatim text of the body paragraphs of a DOCX (WordprocessingML) document, paragraphs inside table cells included, the canonical selector `p/<n>` of each paragraph, paragraph fragments (style, heading level, table position) and, on demand, the selector `doc` for the whole text (all non-empty paragraphs joined by line feeds). It assigns no work role to any paragraph. An administrator installs it; a workflow pack declares the dependency and the run locks the pack digest. A document that is not a valid DOCX returns a structured parse failure: nothing is guessed and no body text is classified.
