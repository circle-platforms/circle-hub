---
name: case-fidelity
description: Independently check whether an automated case, written by a person or produced by a tool, keeps the original case scenario, by building a blind brief and checking the structure of an independent auditor's or model's judgment.
---

# Scenario fidelity (`scenario-fidelity-brief@2`; no model call, read-only input, new output mode `0600`)
- `node '<技能目录>/tools/fidelity-audit.ts' brief --original '<原始用例JSON>' --plan '<自动化用例JSON>' --out '<简报JSON>'`: write a blind brief that includes `literal_lengths` and `mechanical.exemptions`.
- `node '<技能目录>/tools/fidelity-audit.ts' check --file '<判断JSON>' --brief '<简报JSON>'`: check the judgment fields, `brief_sha256`, step coverage and structured `rows`.
