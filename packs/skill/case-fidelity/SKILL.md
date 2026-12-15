---
name: case-fidelity
description: Independently check whether an automated case, written by a person or produced by a tool, keeps the original case scenario. Build a blind brief with precondition-exemption grounds, render the question within the length budget, and check the structure of an independent auditor's or model's judgment.
---

# Scenario fidelity (`scenario-fidelity-brief@2`; no model call, read-only input, new output mode `0600`)
- `node '<skill directory>/tools/fidelity-audit.ts' brief --original '<original case JSON>' --plan '<automated case JSON>' --out '<brief JSON>'`: write a blind brief that includes `literal_lengths` and `mechanical.exemptions`.
- `node '<skill directory>/tools/fidelity-audit.ts' check --file '<judgment JSON>' --brief '<brief JSON>'`: check the judgment fields, `brief_sha256`, step coverage and structured `rows`.
