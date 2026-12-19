# packs/skill/jev-judge

客户端侧 Jev 判断通用 skill 包（`kind: "skill"`，`schema: "skill@1"`），只跑在客户端侧，Hub 永不调用模型。把 Jev 作为判断器的工作流自带`内嵌`模块 `jev-client`，`不需要装本 skill`；命令行工具仅用于集成者已在`守卫`里放行的主目录，且`只有所有者允许的内容`（2026-11-23）可发往固定地址 `https://api.typesafe.ai/v1/systemone`。密钥用 `/secrets JEV_API_KEY` 存，仅从 `--key-stdin` 第一行传入，不读环境变量；答案必带 `status: "未确认"`、`decided_by: "模型"` 与 `model_version`，没有为任何用途校准过阈值。

- TLS 与传输：`transport.ts` 固定 `rejectUnauthorized: true`（`NODE_TLS_REJECT_UNAUTHORIZED=0` 压不过），仅用 Node 自带的根证书，不是操作系统的证书库。
- 请求/应答/重试：`noul`/`choice`/`score` 本地检查，仅 `429` 与 `529` 按 `Retry-After`（0.5–30s，缺省 2s）重发一次，超时与断连不重发；`tools/jev-judge.ts` 通过嵌入 `run-tools/http-resilience` 共用统一报错格式与脱敏。

| `code` | 类别 | 什么时候 |
|---|---|---|
| `invalid_request` | 参数无效 | 请求或客户端配置检查不合格，没有发出请求 |
| `request_too_large` | 参数无效 | 请求体超过 32 MiB（没有发出），或服务回 `413` |
| `context_too_long` | 参数无效 | 服务回 `400` 或 `422`，并写明 `max_tokens_exceeded` |
| `request_rejected` | 参数无效 | 服务回 `400` 或 `422`，没有写明原因 |
| `invalid_key` | 无权限 | 密钥未通过本地检查，没有发出请求 |
| `unauthorized` | 无权限 | 服务回 `401` |
| `forbidden` | 无权限 | 服务回 `403` |
| `rate_limited` | 暂时不可用 | 服务回 `429`，重试一次后仍被拒（`retryable` 为真） |
| `overloaded` | 暂时不可用 | 服务回 `529`，重试一次后仍被拒（`retryable` 为真） |
| `service_error` | 暂时不可用 | 服务回 5xx，不重发 |
| `unexpected_status` | 暂时不可用 | 其余状态，含重定向，不重发 |
| `timeout` | 暂时不可用 | 超时，不重发 |
| `connection_lost` | 暂时不可用 | 连接失败或中断，不重发 |
| `invalid_response` | 暂时不可用 | 应答不合格、太大、不是 UTF-8 或出现密钥 |
| `audit_failed` | 参数无效或暂时不可用 | 审计文件在请求前或应答后写不进 |

- 嵌入：`embeds` 写入 `{ "pack": "jev-judge", "version": "1.0.2", "module": "jev-client" }`。验证：`node --test --test-concurrency=1 "packs/skill/jev-judge/**/*.test.ts"`、`node packs/skill/jev-judge/api.ts check`、`npx tsc --noEmit`。
