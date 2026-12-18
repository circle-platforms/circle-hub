# packs/skill/plumb

客户端侧 Plumb 推理网关 skill 包（`kind: "skill"`，`schema: "skill@1"`），只跑在客户端侧，遵循 Decision 15（Hub 永不调用模型）。
- `functions/modules/plumb-client/`：受 `PLUMB_CA_FILE`/`PLUMB_CA_SHA256` 校验约束的 HTTPS 客户端，校验响应披露字段（接受 `unconfirmed`/`未确认` 与 `model`/`模型` 并归一化为 `status: "unconfirmed"`、`decided_by: "model"`）与 `model_version`；网关上限（32 题 / 256 对 / 1 MiB / 2 并发 / 60 RPM）见 `gateway-limits.ts`。
- `tools/plumb.ts`：受守卫 CLI，嵌入 `run-tools/http-resilience` 共用指数退避、`Retry-After`、端点断路器与标准报错格式；`wake --wait` 连续 60 秒见 `backend_state: "failed"` 立即以 `503 backend_failed` 终止，非回环不能用明文 HTTP，密钥仅经标准输入传入并在输出/审计中脱敏。
- 验证：`node --test --test-concurrency=1 "packs/skill/plumb/**/*.test.ts"` 与 `node packs/skill/plumb/api.ts check`。
