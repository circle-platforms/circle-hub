---
name: plumb
description: 在客户端查 Plumb 推理网关的模型与就绪状态、唤醒空闲后端或提交判别题时使用；判别结果是模型判断、未经确认。工作流另以内嵌模块使用同一个客户端，不代 Hub 调用模型。
---

# Plumb 判断客户端
带值选项一律写成 `--选项 值`（不用 `=`），密钥只经标准输入第一行传入。Hub 不调用模型。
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
- 唤醒后若连续 60 秒轮询均报 `backend_state: "failed"`，立即以 `backend_failed` 结束并附网关原因；遇 `backend_failed` 或唤醒被拒 `backend_down` 请管理员检查，不再重复唤醒。
- 批判按 `<=32` 题、展开 `<=256` 对、请求体 `<=1 MiB` 自动分片，并发 `<=2`；非回环强制 `https://` 与 `PLUMB_CA_FILE`/`PLUMB_CA_SHA256`。
- 返回必核 `status: "未确认"`、`decided_by: "模型"` 与 `model_version`；`POST` 超时（`408`/`504`）与断连不自动重发，遇 `413` 请裁剪或拆分请求。
