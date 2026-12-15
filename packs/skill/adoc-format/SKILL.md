---
name: adoc-format
description: Walk an AsciiDoc book directory at one fixed revision and list every source; do not parse the body or guess from a product's naming rules, because the product pack declares how the directory is laid out.
---

# AsciiDoc directory read

Walk an AsciiDoc book directory at one SVN revision. Each book is the directory of its main file. Read the whole set, do not truncate it and do not split it into batches, and list every subdirectory and every adoc source. The product pack declares the version line's directory layout in `layout`. Do not guess from a product's naming rules. This pack registers no parser, does not parse adoc bodies, and does not judge a work role.
