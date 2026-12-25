---
name: recompose
description: Recompose raw mind-map test cases into structured recomposed records with verbatim quotes, adapted executable commands, explicit preconditions, and open issues, either standalone or as stage 1 of case-compile. Triggers on Chinese phrases like “用例重组”, “重组测试用例”, “整理测试用例”, or “做一下用例重组”.
---

# Recompose

Turns the test cases of a mind map into records that automated plans are written from: which commands the steps of the author are, what has to hold before they work, and what nobody has said. `case-compile` runs this by itself as its first stage. The steps below are for a recomposition on its own.

The tools are in `tools/` of this skill's directory. Run each on one line, `node '<skill directory>/tools/<script>.ts' --flag 'value'`, with paths inside the work directory. The client fills in `%HUB_URL%` and `%HUB_TOKEN%`. The token goes in through the lines behind the command (`<<'EOF'` / `%HUB_TOKEN%` / `EOF`), never into the command or a file.

<reply_template>
User-facing reply: write one Chinese sentence per test case with ID, title, and conclusion. Use only “通过”, “未通过”, or “没有得出结论”; label model judgments as unconfirmed, and don't turn “没有得出结论” into “通过” or “未通过”. Include cause and next step only for “未通过” or “没有得出结论”, using only the generated vocabulary attribution labels: “缺资料”, “测试用例的问题”, “编写模型的问题”, “临时故障”, “设备的问题”, or “还没查清”. Put evidence and decider last (decider: “程序”, “模型”, or “用户”). Keep tool parameters, internal IDs, and internal references out of user-facing text.
</reply_template>

## 1. Open a run and download it

```text
start_run: pack=recompose; inputs.subject=<the mind map>; inputs.evidence=<its specification, where there is one>
product, build, version: the ones the plans will be written for; the run locks the manual and the command tree of that build
parameters.scope (optional): {"words":"<the scope in the user's words>","cases":["<autoid>",...]}
```

Without `scope` the run has every test case with an `autoid` that is not marked as non-automated. With it, it has the named ones, and a later `case-compile` with the same `scope` can take them over or fewer; other cases need a new run. A run is complete when each of its cases has a record.

```sh
node '<skill directory>/tools/download-run.ts' --hub %HUB_URL% --run '<recompose run id>' --out '<new dir>' <<'EOF'
%HUB_TOKEN%
EOF
```

The directory holds `items/<index>.json` (one test case each, the author's sentences in `fields.atoms` and, where there are any, in `fields.branch_notes` what he wrote once for every case of a branch, each line of it a condition of the case like one of its own steps), `sources.json` with the files it names in `sources/`, and `knowledge/` with the manual and the command tree. A line `· Ref tree:...` above an entry there is its reference, not manual text. Entries with `src <hex> line <a>-<b>` stand in the order of the manual, those without it do not.

## 2. Write the records

One JSON file for each test case. `tools/record-file.md` of this skill says what a record holds, shows a complete one and explains its fields. A decision of the user, in `scope.md` or in his words, holds over the author's text. Do not ask about a test case: what no source says goes into its record as an open issue.

## 3. Check and hand in

```sh
node '<skill directory>/tools/check-record.ts' --file '<recomposed dir>' --run '<downloaded run dir>' --new yes
node '<skill directory>/tools/submit-records.ts' --hub %HUB_URL% --run '<recompose run id>' --model '<model>' --records '<recomposed dir>' <<'EOF'
%HUB_TOKEN%
EOF
```

The check runs offline with the checks of the Hub. Hand in when it says `ok`, or when every problem left has the verdict `inconc`: the Hub can read references that the download does not hold. What the Hub refuses is not accepted; report it with its place and value.

## 4. Go on to the plans

`case-compile` takes an accepted recomposition over: give `--recompose-run` (the run id) and `--recompose-record` (`run_reference` in `references.json`) to its `open-compile.ts`. Accepted records are not changed any more. A later decision of the user goes into `scope.md`, as a line `User decision: <his words>` under `## Global` or `## Case <full id>`; under another heading it does not count.
