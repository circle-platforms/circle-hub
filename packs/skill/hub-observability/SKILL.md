---
name: hub-observability
description: Query Hub call logs, session tool invocations, failures, latency, and resource usage through the active signed-in Hub MCP connection. Triggers on Chinese phrases like “查一下这次会话调了哪些 Hub 工具”, “哪次调用失败了”, “这次运行慢在哪里”, or “用了多少资源”.
---

# Hub call observation

Query through the Hub MCP connection that is already signed in. A user can query that user's own calls. An administrator can query the team's calls and filter by user id. When there is no connection, tell the user to connect the client to the Hub and sign in.

- Recent calls: `get_nodes {"observability":{"calls":{}}}`. `calls` may add `tool`, `user`, `run`, `trace`, or UTC `from` and `to` (the start is included, the end is excluded). When turning the page, keep the filters and pass the returned `next` unchanged as `calls.cursor`.
- A session: `get_nodes {"observability":{"calls":{"session":"<the session id recorded on the call>"}}}`. The session id is declared by the client. Reused, it may cover more than one call. When the client did not report a session id the field is empty. Filter by time, tool or run, and say that which session it belongs to is unknown.
- Steps and usage: `get_nodes {"observability":{"trace":"<the call's trace_id>"}}`. Match the call with `span_id`. When the name, version or platform the client declared is empty, write unknown. One trace can have more than one call root. A parent step's usage already includes its child steps. The total of one call is taken only from that call's root step. Report the usage field and its unit. For example `db.queries` is a query count and `sandbox.ms` is sandbox time.

The call log and the trace are diagnostic data. State the call's status, the submission receipt and the business verification result separately. A trace may not have been written yet, may be past the 14-day retention, may be past the return limit, or may not be visible to the current account. Report the missing detail or the truncation, and keep the calls that can be checked. A client's local tools, the conversation, and the model's token usage are outside what the Hub observes.
