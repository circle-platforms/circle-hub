---
name: judge-tools
description: Call Plumb, Jev or a model judge through one client, force an uncalibrated question type to stay advisory, and compute precision, recall, F1 and Cohen's κ from device output, read-only.
---

# One judgment client and calibration counts (judgment)
Runs only on the client. It does not call a model for the Hub. An uncalibrated question type (`calibrated !== true`) is forced to `advisory_only: true` and `gate.action: "review"`. The statistics tool drops unobserved rows (`truncated`, `none`, `inconc`, `error`) before it computes the measures:
`node '<技能目录>/tools/judgment.ts' calibrate --input '<记录JSON>'`
