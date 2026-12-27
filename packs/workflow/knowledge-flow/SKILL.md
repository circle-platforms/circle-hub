---
name: knowledge-flow
description: Create a personal knowledge base, register an R&D spec or SVN path as a declared version supplement, ingest client-side RAG chunks and embeddings, or record a manual-fallback decision when official docs are absent. Triggers on Chinese phrases like “自建知识库”, “把 spec 或 SVN 设为补充来源”, “写入 RAG 切片和向量”, or “记下等文档发布还是强行继续的选择”.
---

# A user's own knowledge base (knowledge-flow)

This workflow has one input: `subject`, a JSON document. The Hub registers it when the run starts (`start_run`). What is registered is the knowledge base of the account that started the run. An administrator does not sync it first, and no result has to be submitted for the registration. The run still ends with `submit_result`, as usual. The Hub calls no model. It only checks and stores.

## Creating a knowledge base

1. Upload the definition (`knowledge-flow@1`) with `upload_file`, and write the reference into `subject`. Upload a document the definition uses first, and write that reference into the definition's source. The same reference may also be bound on `originals`, which is what a quotation of the original words uses during the run.
2. The account that starts the run is the maintainer. `maintainer` in the definition must be that account. Written as someone else, the whole run is refused and nothing is created. A knowledge-base id someone else already uses cannot be taken or changed.
3. Five sources (`source.kind`), chosen by the user:
   - `mcp_platform`: use the content and the structure that already exist in a connected system. Write only the position (`locators`). The content is not stored in the Hub. Each use reads it under the reader's own permission.
   - `rag`: slicing and embedding are done on this side (Circle, or the bot). The Hub calls no model. Create the base first, then write `rag-ingest-batch@1` with this workflow (the slice's original, the byte range, the digest of the original text, the vector). The Hub checks that each span sits in the original and that the digest matches, then stores it.
   - `plain_text`: an uploaded plain-text, Markdown or AsciiDoc original.
   - `circle_memory`: Circle memory the user explicitly chose, exported as one original, uploaded, then attached.
   - `external_kb`: a resource and a collection of an external knowledge base, read-only.
4. The answer states the knowledge base's id and title, the source, who maintains it, and who can use it now.

## Who can use it

- A knowledge base that was just created can be read, listed and asked only by its maintainer. An administrator is not an exception. An administrator can see only that it exists and who maintains it.
- `visibility: public` in the definition is only a request. Making it 通用 is an administrator's decision (`circle-hub knowledge flow-set <id> public`, or the console). After that, each person uses it under that person's own permission to read the product.
- When the maintainer's account is disabled, that maintainer's public knowledge bases stop being available to other people.

## How to ask

- Ask in Circle as with any other knowledge: `get_nodes` with `search` (by words) and `scope` finds the passages, in one's own knowledge bases and in the public ones, that contain those words. The content of an `mcp_platform` or `external_kb` knowledge base stays in that system. A word search does not read it, and the answer says it was not searched.
- `resources/list` lists the knowledge bases that can be read (`circle-flow://<id>`). `resources/read` reads the definition.
- The answer does not carry a source code. A passage's reference is in the machine-readable part of the answer. A quotation of the original words is verbatim. The Hub checks it against the original. What the manual does not write is said as not written. Do not invent it.

## When a new version has no manual

When the version locked by `start_run` has no manual on the document server, the Hub's answer says which version and where it looked, and the user chooses:

1. Wait for the document release: do not use this version yet.
2. Continue anyway: set a development spec, SVN, or a similar document as a source of the knowledge base. The definition writes `product_scope` (the product) and `version_line` (the version line), and `provenance_grade` is `declared_supplement`. This knowledge base is attached to that version's knowledge. Only the user who set it carries it when reading that version. It is marked as a supplementary source that user set. It is not the published manual.

The user's choice can be recorded as `manual-fallback-decision@1` (`wait_for_docs`, or `force_continue_with_declared_sources`; continuing anyway attaches at least one source).
