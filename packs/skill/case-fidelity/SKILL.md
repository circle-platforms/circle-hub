---
name: case-fidelity
description: Build the brief of a blind audit that looks for a wrong device an automated test case would still pass, render step prompts for judgment services within token budgets, and validate the verdicts. 场景保真检查、保真审计、检查自动化用例是否保留测试用例场景时使用。
---

# Scenario-Fidelity Audit (`scenario-fidelity-brief@4`)

Local read-only tools that never call models and write new `0600` output files without overwriting existing paths.

## Terms
- **Brief** (`scenario-fidelity-brief@4`): digest-locked JSON with the author's case, the plan in one form (what runs where, and what has to hold on each output), one question and the form of the answer. The question is whether a device that does not do what the author expects would still pass.
- **Verdict**: JSON with one row in `steps` for each author step and a Chinese `disclosure` for the people who read the report. A counterexample makes the row of its step `changed`, and `rationale` is the counterexample.

## Commands
- To build a brief:
  `node '<skill_dir>/tools/fidelity-audit.ts' brief --original '<case_json>' --plan '<plan_json>' --out '<brief_json>'`
- To check verdict fields, `brief_sha256`, step coverage, and structured `rows`:
  `node '<skill_dir>/tools/fidelity-audit.ts' check --file '<verdict_json>' --brief '<brief_json>'`
