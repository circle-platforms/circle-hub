# 运行工具通用 skill 包（run-tools）

- `functions/modules/hub-client/`：仅依赖 Node 内置模块，供工作流经 `embeds` 下载运行、知识根（`knowledge/`）及分文件提交。模型自己运行的工具会遇到的失败，以及原因会转告模型的失败，在中文旁边带有英文（`HubCallError.for_model`、`HubReplyError.english`）；其余失败只有中文，给人看。
- `functions/modules/http-resilience/`：统一 HTTP 弹性重试（Full Jitter 退避、`Retry-After`、409 冲突重读、`423/429/503` 重试、非重试状态快败、`EndpointCircuitBreaker`、`ResilienceClock`）与报错/脱敏工具。
- 重签：`node packs/skill/run-tools/api.ts sign`（发布消费方前须先升本包版本、同步 `embeds` 并重签）。
