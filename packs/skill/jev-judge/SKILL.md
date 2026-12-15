---
name: jev-judge
description: In a client home where the integrator has allowed this tool, hand material and yes/no, single-choice or score questions to TypeSafe Jev and take back a model judgment with a probability. The answer is a model judgment, not confirmed, and is only a reference while checking. A workflow that uses Jev as its judge already embeds the same client and does not need this skill installed. This skill does not call a model for the Hub.
---

# Jev judgment client
Hand one piece of material (`state`) and a few questions to TypeSafe Jev, and take back a model judgment with a probability. A workflow already embeds the client (`jev-client`) and does not need this skill installed. The command line is only for a home the guard has allowed. The Hub does not call a model.

- Disclosure and scope: `status` is `未确认`, `decided_by` is `模型`, and `model_version` is the model name. No threshold has been calibrated for any use. It is only a reference while checking, and it is not an approved conclusion. Send it only to the fixed address `https://api.typesafe.ai/v1/systemone`. Only content the owner has allowed (2026-11-23) may go in the request. Store the key with `/secrets JEV_API_KEY`. It is passed only as the first line of standard input.

```text
node '<技能目录>/tools/jev-judge.ts' ask --input '<请求JSON>' --out '<输出目录>' --key-stdin <<'EOF'
%JEV_API_KEY%
EOF
```

- An option is `--option value` (not `=`). Omit `--model` and it is `jev-latest`. `--timeout-ms` defaults to 30000 (the limit is 600000). The request limit is 32 MiB. The output under `--out` is `answers.json` and `audit.jsonl`, which holds only the summary and the usage, and it does not overwrite a file that already exists.
- Question types: `noul` (`criteria` is only `true` or `false`), `choice` (1 to 255 keys that are not purely numeric), `score` (2 to 10 levels). If either the request or the answer fails a check, the whole thing is refused. Only `429` and `529` are sent again, once, according to `Retry-After`. A request that timed out, or whose connection dropped, is not sent again.
