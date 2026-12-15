---
name: run-tools
description: Embedded in a workflow and not loaded on its own. Local client tools fetch a run export and submit files, and share exponential backoff, Retry-After and an endpoint circuit breaker. They do not judge content.
---

# Run tools
Shared embedded modules for a Hub run and for calls the client makes outward: `hub-client` (download a run, the knowledge root and file-by-file submit) and `http-resilience` (exponential backoff with full jitter, `Retry-After`, HTTP status classes, `EndpointCircuitBreaker` and redaction). Every content check stays on the Hub. This pack does not judge content.
