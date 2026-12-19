---
name: plumb
description: Query Plumb inference gateway models and readiness status, wake an idle backend, or submit judgment tasks from the client; judgments stay unconfirmed model outputs. 查 Plumb 模型与状态、唤醒 Plumb 后端、提交判别题时使用。
---

# Plumb Judgment Client

Client-side CLI for the Plumb inference gateway. Pass option values with a space (`--option value`, not `=`), and pass the API key only on the first line of stdin. The Hub never calls models.

## Commands

```text
node '<skill_dir>/tools/plumb.ts' models --base-url %PLUMB_URL% --key-stdin <<'EOF'
%PLUMB_API_KEY%
EOF
```

```text
node '<skill_dir>/tools/plumb.ts' status --base-url %PLUMB_URL% --model %PLUMB_MODEL% --key-stdin <<'EOF'
%PLUMB_API_KEY%
EOF
```

```text
node '<skill_dir>/tools/plumb.ts' wake --base-url %PLUMB_URL% --wait --timeout-sec 720 --model %PLUMB_MODEL% --key-stdin <<'EOF'
%PLUMB_API_KEY%
EOF
```

```text
node '<skill_dir>/tools/plumb.ts' judge --base-url %PLUMB_URL% --file '<request_json>' --cache-dir .plumb-cache --out plumb-audit.jsonl --key-stdin <<'EOF'
%PLUMB_API_KEY%
EOF
```

## Operational Limits & Safeguards
- If `wake --wait` sees `backend_state: "failed"` for 60 consecutive seconds, it exits with `backend_failed` and quotes the gateway reason. If you see `backend_failed` or `backend_down`, ask an administrator to inspect the backend rather than waking again.
- Batch judge requests split automatically at `<= 32` questions, `<= 256` expanded pairs, and `<= 1 MiB` body size, with concurrency `<= 2`. Non-loopback endpoints require `https://` and `PLUMB_CA_FILE`/`PLUMB_CA_SHA256`.
- Every response is checked for unconfirmed model disclosure (`status: "unconfirmed"` / `"未确认"`, `decided_by: "model"` / `"模型"`, normalized to `"unconfirmed"` / `"model"`) and `model_version`. Timed-out (`408`/`504`) or dropped `POST` requests aren't retried automatically; if you get `413`, trim or split the request.
