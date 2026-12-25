# The record of a test case

One JSON object for one test case. `check-record.ts` names each fault with its place, what stands there and what is taken.

A record keeps three things apart: what a source says, what you conclude from it, and what nobody says. The sources are the author's text, the manual and the command tree of the build, and the specification where the task names one. The mind map is the author's text, its title included.

The record weakens, replaces and drops none of the author's steps and expected results and adds no aim of its own. Addresses, names and accounts of a test environment are unknown here; they come in when the plan is written.

## A complete file

```json
{
  "item": "n/case-1",
  "method": {
    "kind": "declared",
    "text": "执行 show health，看 pool 1 一行的 interval",
    "sources": ["src:<64 hex>/kityminder@1/n/expected-1"],
    "basis": "作者在期望里写明了命令和要看的值"
  },
  "execution_context": { "segment": null, "identity": { "from_plan": true }, "depth": 1, "quote": "全局下的健康检查" },
  "preconditions": [
    {
      "atom_id": "a1",
      "adjudication_state": "missing_prerequisite",
      "summary": "健康检查默认关闭，要先执行 widget health on",
      "source_refs": ["tree:<root>/manual/<chapter>@<digest>"]
    },
    {
      "atom_id": "a2",
      "adjudication_state": "settled",
      "quote": "interval：两次探测之间的秒数",
      "summary": "期望里的 5 是 5 秒",
      "source_refs": ["src:<64 hex>"]
    }
  ],
  "branch_conditions": [
    { "line": "探测发到 8081 端口", "summary": "默认是业务端口，要先执行 widget health port 8081", "quote": "port：默认与业务端口相同", "source_refs": ["tree:<root>/manual/<chapter>@<digest>"] }
  ],
  "adapted": [
    {
      "atom_id": "a1",
      "action": "equivalent_form",
      "adapted_text": "widget health probe \"pool 1\" 192.0.2.10 5",
      "commands": ["widget health probe \"pool 1\" 192.0.2.10 5"],
      "equivalence_reason": "名字里有空格，只加了双引号",
      "equivalence_refs": ["tree:<root>/commands/widget/health/probe@<digest>"]
    }
  ],
  "parameter_bindings": [{ "atom_id": "a1", "original_literal": "192.0.2.10" }],
  "open_issues": [
    {
      "atom_id": "a2",
      "missing": "没有写配置后多久生效",
      "conclusion": "推断：马上生效，执行一次 show health 就能看到"
    }
  ]
}
```

## Fields

`item` and `method` are required, and `branch_conditions` where there is a note. Leave out what has nothing to say. `atom_id` is the `id` of one of the author's sentences in `fields.atoms`; several rows can have the same one.

- `item`: the `id` at the top level of the item file.
- `method`: how the expected result is seen. `kind` is `declared` when the author says it, also when he writes only the result; `recomposed` when the manual or the specification says it; `missing` when nobody does, with a row in `open_issues`.
- `preconditions`: a row for each thing that a source says and the plan has to keep to.
  - `missing_prerequisite`: the step needs it and the case does not say it. `summary` names the command that sets it up, and the writer builds it. It is no row where the case tests that it is absent. The level or view that a command runs in (`级别`) needs no row either: the methods of the plan enter it.
  - `settled`: a definition or a rule that a source states, such as what a column of an output means. `quote` is its sentence, word for word. `summary` is yours: what the sentence means for this case, or nothing.
- `branch_conditions`: each line of `fields.branch_notes` is a condition of this case like its own steps, and has a row or more. `summary` says what it asks here and what brings it about. Where a source other than the author says so, `quote` is its sentence and `source_refs` the place. `replaced_by` is the `atom_id` of a sentence of this case that says otherwise; the rest of the line holds.
- `adapted`: the commands of a step of the author that cannot be sent to the device as he wrote them. The writer works from his own words where a step has no row. Several rows for one step are its commands in order, each with its own `action`.
  - `equivalent_form`: the same command written otherwise. Added quotes are such a form; `cmd-lookup.ts --check` tells whether a value needs them.
  - `structural_completion`: a command that the author implies and does not write; a name in it that he does not give can be any.
  - `parameter_change`: the manual or the command tree excludes what he wrote, and he expects success. The change is the smallest they allow and keeps the object, the action and the boundary under test (length, type, number). A case that tests a wrong value keeps it.
  - Where the change touches what the case tests, `load_bearing` is `true` and `conditions` say when it is equivalent.
  - These have no row, because the writer makes them: what runs on a test host or in the Linux shell of the device; a command that only enters a partition; a command that needs an address which the author did not write, also where it is the step itself. A `missing_prerequisite` row names the last one and what it needs.
- `parameter_bindings`: a row for each address of the author's own lab. It stays in his command and again in `original_literal`; the plan has one of the test environment in its place. An address that is itself tested, such as a value to match, has no row.
- `execution_context`: where a level of `fields.path` names the scope or the identity that the steps run in. `segment` is `null` for the global scope, the name of the partition, or `{"named": false}` for a partition without a name. `identity` is the word for it, or `{"from_plan": true}` where no level names one. `depth` is the level (the root is 0) and `quote` its whole text; `identity_depth` and `identity_quote` stand beside them when another level names the identity.
- `execution_parts`: in place of `execution_context` when the steps run in different scopes: a row for each step with its `atom_id` and the same fields.
- `open_issues`: what the plan needs and no source says. `missing` names it. `conclusion` is what you take instead, if anything; the writer sees that it is yours. Contradictions that no `replaced_by` settles stand here too, and the case goes on:
  - Two sentences of the author exclude each other, so that no device can satisfy both: both in `contradicting_sentences`, word for word.
  - The specification says otherwise than he expects: its sentence in `quote`, word for word, and its reference in `source_ref`. Only where it says that the device does not have the function under test at all, also `specification_unsupported: true`.

`sources`, `source_refs` and `equivalence_refs` take references, copied whole: the `reference` of a sentence in `fields.atoms` or of a note in `fields.branch_notes`; `tree:...@<digest>` behind `· Ref`; the reference of the specification from the task file.

`text`, `basis`, `summary`, `missing`, `conclusion` and the reasons are in Chinese, without references and run ids: people read them too.
