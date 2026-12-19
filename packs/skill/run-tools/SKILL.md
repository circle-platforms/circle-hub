---
name: run-tools
description: Workflow-embedded client modules (not loaded standalone) providing Hub run export downloads, per-file result submission, exponential backoff with Retry-After, and endpoint circuit breakers without evaluating content. Triggers on Chinese phrases like “运行导出下载”, “分文件提交”, or “客户端重试与断路器”.
---

# Run tools (`run-tools`)

## Scope
This skill pack is embedded into workflow packs rather than loaded standalone. It exposes two client-side modules that do not evaluate or verify submission content (all content verification stays on the Hub):

- **`hub-client`**: downloads Hub run exports, bound sources, and locked knowledge roots, and submits per-file payloads with idempotent retry boundaries.
- **`http-resilience`**: provides full-jitter exponential backoff, `Retry-After` parsing, HTTP status classification, `EndpointCircuitBreaker`, and redacted call-error formatting.
