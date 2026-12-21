# Compile scopes

The compile-flow workflow is the entry point. One launch can compile many scopes (编译范围), each with its own case recomposition, plan authoring, test execution, rework and delivery. Scope sizing follows Circle's workflow concurrency setting, `CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS`, with a default of six in Circle 1.26.0. The pack has no separate scope-size argument. User selection is expressed with the existing `args.scope`, `args.autoid` and `args.exclude` arguments.

## Selection and recorded paths

At the first open, `open-compile.ts --schedule <root open record>` reads the mind map when the selection may exceed one scope. It freezes the source and selected case identities in the first open record, then divides the selection in mind-map order. Duplicate case identifiers and unnumbered cases reported by the reader stay in the selection record's skipped data. A small explicit scope can open directly without reading the whole mind map. Single-case and single-scope compiles retain the ordinary workflow layout.

For multiple scopes, with the default root file names:

| File or directory | Role |
|---|---|
| `open-compile.json` | First open record, with `selection` holding the frozen source and scope groups |
| `pipeline.json`, `compile-checkpoint.json`, `plan-run/`, `recompose-run/` | First scope state |
| `compile-scopes/index.json` | Schedule, recorded as `compile-scopes@1` |
| `compile-scopes/2/`, `compile-scopes/3/`, … | Later scopes and their own open records, pipeline states, checkpoints and runs |
| `delivery-N/` in each scope | The scope's own delivery, including evidence for each workbook that was executed |
| `delivery-final/` | The combined delivery when all scopes have finished |

The index holds the ordered groups of selected cases. Its first incomplete entry is the active scope. Each following scope uses the source, product, build, booking and document bindings of the first open. Its run requests the first plan run's frozen knowledge with `knowledge_of`. The case key is the position in the complete selection, so task and agent labels identify a case across scopes.

The workflow checks the current inputs on re-entry and reads the delivered scopes' run records for access. It can continue from its latest scope checkpoint or renew the active scope for a changed compile workflow pack. Changes to other frozen inputs follow the existing set-aside policy. A completed compile with a different case selection follows that policy too. The files and index are written by the workflow tools.

## Scope delivery and final assembly

The workflow's internal commands use `pipeline.ts position` with the root paths. Its `schedule` records the active scope's paths, number, total and completion state. For each completed scope:

- `assemble-delivery.ts` receives the active scope's own state and open record, plus `--keep-input yes --keep-booking yes`. It keeps `delivery-input.json` and records its digest in `delivery.json`.
- `pipeline.ts finish-scope --state <active state> --open <root open record> --out <scope delivery dir> --result <delivery.json digest>` registers that delivery. A scope whose cases all ended excluded can be registered without `--out` and `--result`, with per-case reasons.
- The workflow reads the index again, opens the next scope if needed, and continues on the same booking.

When all scopes have completed, the internal command is:

```sh
node '<skill directory>/tools/assemble-scopes.ts' --hub %HUB_URL% --index 'compile-scopes/index.json' --open 'open-compile.json' --state 'pipeline.json' --out 'delivery-final' <<'EOF'
%HUB_TOKEN%
EOF
```

The workflow supplies the booking retention or release options if requested. The final tool checks each scope's delivery and report-input digests, then reads each selected execution job from the Hub and verifies the executed file digest and passing case identities. For multiple accepted workbooks it regenerates the source workbooks from their Hub-recorded plan runs, checks their executed digests, and generates the merged `case.xlsx`.

A single accepted workbook retains its exact executed bytes. A combined workbook has `pass_volume.executed_as_whole: false` and `composed_of` entries in `delivery.json`. These entries identify the source scope, delivery path, workbook digest, run, job, plan run and cases. This provides evidence of each source workbook's test execution. The combined file has not itself been executed as a whole.

The unsuccessful workbook uses the last available automation case for each eligible undelivered item and is never submitted for test execution. Where an automation case was never written, there is only a case outcome and its recorded reason. Missing observations remain unknown. The final directory contains the applicable `case.xlsx`, `unsuccessful_cases.xlsx`, `delivery_report.md`, `unsuccessful_cases.md`, `delivery.json` and `junit.xml`. Every executed source workbook stays in its own scope directory. When no scope has a delivery, the workflow returns the accumulated case outcomes and booking status.

Final assembly retains intermediate reads and writes a temporary directory before installing the completed output directory. If interrupted, its recorded digests permit resuming the same final assembly. A complete index routes the next invocation directly to final assembly without another test execution.

## Assignments and unfinished results

Circle runs the workflow's subagents and applies its general policies for model requests, stalled workflow agents and structured results. The compile workflow records the returned plan, rejection or missing result for each assignment, and proceeds with independently ready cases. It does not dispatch the same failed task again by resetting an attempt count or starting another workflow automatically.

When a recomposition, authoring or audit assignment ends without a usable result, the workflow records the case's stopped state. A failure analysis that returns no usable conclusion leaves the analysis unknown and preserves the actual device observation. The final delivery reports completed test executions and their workbook evidence, along with unfinished or unexecuted cases and the recorded reasons. A new device observation can support a new rework task.

When Plumb or Jev refuses a judging call, the pipeline can keep a `judge_refused` case at its current gate. The correction of the judge configuration and a deliberate new launch permit the same plan to be checked again. The main agent reads the workflow result and decides what further work is appropriate. See `tools/restart.md` for the business-state recovery rules.

Earlier completed scopes continue to provide their recorded execution evidence when a subsequent scope stops.
