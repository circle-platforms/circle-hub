---
name: judge-tools
description: Run Plumb, Jev, or model judgment providers on the client with uncalibrated-advisory enforcement, and compute read-only precision, recall, F1, and Cohen's kappa calibration stats from observed device outcomes. Triggers on Chinese phrases like “统一判断”, “标定统计”, “计算精确率召回率”, or “未标定只作参考”.
---

# Unified judgment and calibration stats (`judge-tools`)

## Terms
- **Uncalibrated question type**: a `(provider, question_type, task)` combination where `calibration.calibrated !== true`.
- **Unobserved outcome**: a record whose `actual_outcome` is `truncated`, `none`, `inconc`, or `error`, or has `excluded: true`.

## Client-side boundary
All provider calls and calibration computations run on the client side; this skill does not call a model on behalf of the Hub. Every judgment emitted by `evaluateJudgments` carries a normalized `{ status: "unconfirmed", decided_by: "model", model_version }` disclosure (accepting both English and Chinese wire markers from gateways) and forces `advisory_only: true` with `gate.action: "review"` whenever `calibration.calibrated !== true`.

## Computing calibration stats
To compute precision, recall, F1, macro-F1, confusion matrices, and Cohen's kappa after excluding unobserved outcomes:

```sh
node '<skill_dir>/tools/judgment.ts' calibrate --input '<records_json>'
```

Add `--out '<stats_json>'` to write the report to a new `0600` file in addition to stdout. Pass value-bearing options separated by a space rather than `=`.
