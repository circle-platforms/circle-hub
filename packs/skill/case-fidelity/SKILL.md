---
name: case-fidelity
description: Build blind scenario-fidelity audit briefs with grounded precondition exemptions, render step prompts within token budgets, and validate independent audit verdicts for automated test cases. 场景保真检查、保真审计、检查自动化用例是否保留测试用例场景时使用。
---

# Scenario-Fidelity Audit (`scenario-fidelity-brief@3`)

Local read-only tools that never call models and write new `0600` output files without overwriting existing paths.

## Terms
- **Blind brief** (`scenario-fidelity-brief@3`): Digest-locked JSON containing author steps, expectations, plan blocks, `literal_lengths`, `mechanical.exemptions`, and audit rules.
- **Verdict JSON**: Independent judgment object containing per-step `steps` rows and a Chinese `disclosure` summary for users.

## Commands
- To build a blind brief with `literal_lengths` and `mechanical.exemptions`:
  `node '<skill_dir>/tools/fidelity-audit.ts' brief --original '<case_json>' --plan '<plan_json>' --out '<brief_json>'`
- To check verdict fields, `brief_sha256`, step coverage, and structured `rows`:
  `node '<skill_dir>/tools/fidelity-audit.ts' check --file '<verdict_json>' --brief '<brief_json>'`
