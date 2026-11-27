# 场景保真审计
自动化用例交 Hub 前须经独立保真判断（是否改动原始用例场景）；编写模型不自判，也不手写 `data.fidelity`。

## 流水线与评审方式
`pipeline.ts` 在命令核验后调用 `functions/fidelity-{brief,plumb,apply}.ts`：
1. 生成 `.brief.json` 交 Plumb（`sequence` `@2400` token，不截断命令块；超限时先裁早先步骤再折叠 ≥32 字符重复字面为 `«L1»`，仍超或全落 `review` 时用 `node '<技能目录>/tools/task-brief.ts' --role '保真核对'` 派 `case-compile:compile-fidelity` 只读简报写 `.verdict.json`，不覆盖已有同名盲审），遇 503/413 不放行。
2. 选 `--judge jev` 时按步发 TypeSafe（`jev-choice@fidelity-v1`，预算 `32768` token），全部作为未确认参考存 `*.jev-review.json` 交盲审，已答存于 `jev-audit.answers.jsonl`。
3. `data.fidelity` 写入 `ready`（`changed`/`unrealized` 退回重编）；`exemptions` 仅在可验证 `added_precondition` 与配对 `cleanup:true` 下豁免（反向测试不折叠前置）；Hub 同规则重算合法性，内部字段不放进使用者答复。
