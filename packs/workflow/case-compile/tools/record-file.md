# The recomposed record file

One JSON object for one test case. `check-record.ts` builds the full record from it and names every field that is wrong, what it found there and what is allowed.

## A complete file

```json
{
  "item": "n/case-1",
  "method": {
    "kind": "declared",
    "text": "配置后执行 show health，核对 pool1 的探测间隔为 5 秒",
    "sources": ["src:dcffbbfc0d99ef1e2a930c10a2eea81cbbc272aadd2c892440c528578df3f45a/kityminder@1/n/expected-1"],
    "basis": "作者在期望节点写明了观察命令和期望值"
  },
  "slots": [
    {
      "atom_id": "a2",
      "knowledge_location": "has_verification_knowledge",
      "evidence_refs": ["src:dcffbbfc0d99ef1e2a930c10a2eea81cbbc272aadd2c892440c528578df3f45a/kityminder@1/n/expected-1"]
    }
  ],
  "preconditions": [
    {
      "atom_id": "a1",
      "status": "missing",
      "adjudication_state": "missing_prerequisite",
      "summary": "手册写明健康检查默认关闭，要先执行 widget health on",
      "source_refs": ["tree:<root>/manual/<chapter>@<digest>"]
    },
    {
      "atom_id": "a1",
      "status": "declared",
      "adjudication_state": "settled",
      "summary": "Model decision: 原句的 pool1 没有加引号，命令树要求名字加双引号，只加引号，取值不变",
      "source_refs": ["tree:<root>/commands/widget/health/interval@<digest>"]
    }
  ],
  "adapted": [
    {
      "atom_id": "a1",
      "action": "equivalent_form",
      "adapted_text": "widget health interval \"pool1\" 5",
      "commands": ["widget health interval \"pool1\" 5"],
      "equivalence_reason": "只给名字加双引号，对象、取值和动作不变",
      "equivalence_refs": ["tree:<root>/commands/widget/health/interval@<digest>"]
    }
  ],
  "parameter_bindings": [
    { "atom_id": "a1", "slot": "listener_ipv4", "kind": "seat_address", "seat": "dut0", "address_family": "ipv4", "original_literal": "192.0.2.10" }
  ],
  "open_issues": [
    { "atom": "a2", "missing": "作者没有写明在哪条输出里看间隔", "next_action": "编写时按设备的实际输出确定", "audience": "编写模型", "due": "脚本编写之前" }
  ]
}
```

## Fields

- `item` (required): the `id` of the entry in the downloaded item file, such as `n/case-1`. It is not the autoid and not `case_id`.
- `method` (required): how the expected result is verified. `kind`: `declared` (the author says it), `recomposed` (built from the manual), `missing` (nobody says it: then write an `open_issues` row). `declared` and `recomposed` need `text`, `basis` and at least one entry in `sources`.
- `slots`: at most one row for each atom of kind `expectation`. A row that says nothing new can be left out: the tool fills `has_verification_knowledge`. `recomposable_from_elsewhere` needs `evidence_refs`; `genuinely_missing` needs `proposal` or an `open_issues` row.
- `preconditions`: any number of rows for one atom, each with its own condition. An atom without a row gets a settled one from the tool. Pairs of `status` and `adjudication_state`: `declared` with `settled`; `missing` with `missing_prerequisite` or `underdetermined`. `conflict` needs two signing authorities, which a recomposition has not. Optional: `id`, `missing_fact`, `next_action`. Don't write `exit`, `parts` or `adjudicated_by`: the tool fills them.
- `adapted`: only for an atom of kind `action`, and only when a command of the plan differs from the author's words, by quotes too. A sentence that mixes a command with prose needs no row when the command can be used as it stands. `action`: `equivalent_form` (same meaning, other form), `parameter_change` (a value changed), `structural_completion` (a part added that the author implied). Required: `commands`, `equivalence_reason`, `equivalence_refs`. `load_bearing: true` when the change touches what the case tests: then `conditions` says under which it is equivalent. Several rows for one atom share the same `action`.
- `parameter_bindings`: `kind: "seat_address"` for an address of the test environment (`seat`, `address_family`, and `original_literal` when the author wrote an address; no `value`). `author_value`, `catalog_value` for a value that stays or comes from the command tree (`value`, `value_ref`, `decided_by: "model"`).
- `open_issues`: `missing`, `next_action`, `audience` and `due` are all required and not empty. Optional: `atom`, `specification_unsupported: true`.
- `postconditions`: leave it out. The tool writes `unknown` for each action.
- `execution_context`, `execution_parts`: only when the mind-map path itself names a partition or an identity. A path such as "Function > Timers" names neither: leave both out.

## References

`method.sources`, `evidence_refs`, `source_refs`, `equivalence_refs` and `value_ref` take three forms, copied whole:

- the `reference` of an atom of this item (`fields.atoms[].reference`), such as `src:<64 hex>/kityminder@1/n/<node>`, or of one of its `fields.branch_notes`, which the author wrote once for every case of a branch. The reference of another case, or of the whole mind map (its `src:<64 hex>` alone), is refused.
- the reference of a whole specification that is bound to the run, `src:<64 hex>`: a source file with the slot `evidence` in your task file.
- `tree:<root>/...@<digest>` as it stands behind `· Ref` in an answer of `cmd-lookup.ts`, with its `@<digest>`.

## What the check looks for in commands

Every line in `commands` has to parse in the locked command tree, with all required parameters as literals. The author's own sentence is checked only when all of it is a command. No address of the test environment and no `2001:db8::` address goes into a command: bind it as `seat_address`.
