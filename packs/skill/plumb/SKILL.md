---
name: plumb
description: On the client, look up Plumb's models and whether it is ready, wake an idle backend, or submit a discrimination question. The result is a model judgment and is not confirmed. A workflow uses the same client through an embedded module. This skill does not call a model for the Hub.
---

# Plumb judgment client
An option that takes a value is always `--option value` (not `=`). The key is passed only as the first line of standard input. The Hub does not call a model.
```text
node '<技能目录>/tools/plumb.ts' models --base-url %PLUMB_URL% --key-stdin <<'EOF'
%PLUMB_API_KEY%
EOF
```
```text
node '<技能目录>/tools/plumb.ts' status --base-url %PLUMB_URL% --model %PLUMB_MODEL% --key-stdin <<'EOF'
%PLUMB_API_KEY%
EOF
```
```text
node '<技能目录>/tools/plumb.ts' wake --base-url %PLUMB_URL% --wait --timeout-sec 720 --model %PLUMB_MODEL% --key-stdin <<'EOF'
%PLUMB_API_KEY%
EOF
```
```text
node '<技能目录>/tools/plumb.ts' judge --base-url %PLUMB_URL% --file '<请求JSON>' --cache-dir .plumb-cache --out plumb-audit.jsonl --key-stdin <<'EOF'
%PLUMB_API_KEY%
EOF
```
- After a wake, if every poll for 60 seconds in a row reports `backend_state: "failed"`, stop at once with `backend_failed` and attach the gateway's cause. On `backend_failed`, or when a wake is refused as `backend_down`, ask an administrator to check. Do not wake again.
- A discrimination is split automatically at `<=32` questions, `<=256` expanded pairs and a body `<=1 MiB`, with concurrency `<=2`. Off loopback, `https://` and `PLUMB_CA_FILE` / `PLUMB_CA_SHA256` are required.
- The return must show `status: "未确认"`, `decided_by: "模型"` and `model_version`. A `POST` timeout (`408` / `504`) and a dropped connection are not sent again. On `413`, trim or split the request.
