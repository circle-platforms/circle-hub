# Using This Skill in Circle Hub

Resolve the paths below from the root of the Circle Hub repository under development. Every capability—whether in Hub core, hosted components, product packs, system packs, or workflow/skill packs—follows the same reader, terminology, and evidence rules. The checked-out design model, generated contracts, and owning package are the authority for live interfaces.

## Start from authoritative sources

- Check `AGENTS.md` and `contracts/model.json` for terminology, content ownership, and disclosure rules. Read applicable display conditions from `displayRules` in `contracts/model.json`, inspect D05 read/call rules with `node tools/show-element.ts D05`, and verify live vocabulary axes with `node tools/show-element.ts --vocab <axis>`. Formal claims, call refusals, and delivery summaries each have their own rules. Product- or workflow-specific terms live in their owning pack, never in core.
- **Language split (Decisions 262b and 407 / Model v110).** Write every model-facing surface in Structured English: MCP tool, parameter, and JSON Schema descriptions, the answers, refusals, and next steps of every tool, code comments, `SKILL.md` bodies, bundled skill `references/*.md`, skill CLI script errors, subagent prompts (`agents/*.md`), task briefs, and quote-box headers (`· Ref ...`). Write skill frontmatter `description` fields in English and append explicit Chinese trigger phrases (`Triggers on Chinese phrases like “...”`). Write user- and admin-facing surfaces (console UI, CLI output, guides, delivery reports, and model-authored Chinese report fields) in natural Chinese. Preserve verbatim source quotes, CLI commands, device outputs, and protocol tokens in their original language.
- **Two texts of one sentence (Decision 407).** A sentence that the Hub or a pack function stores or throws is written in Chinese. Its English stands in a catalogue under the Chinese sentence, with `{0}`, `{1}` for what is filled in: `hub/server/english/` for the Hub, `tables/english.json` for a pack. `node tools/english-catalogue.ts` (with `--packs` for the packs) lists each sentence without an entry, and the docs checks fail on one. A text that only a tool says is written in English alone. The catalogue is for showing: no program decides on a sentence, Chinese or English. An English text says the fact, the place, what was received, and what is allowed; it is not a word-by-word translation.
- **Single-source contracts and registered codes.** Pull enumerations, error codes, and Chinese labels exclusively from `contracts/generated` (`labelOf` on the right axis, typed `PROTOCOL_CODES` / `CORE_VIOLATION_CODES`, or the pack's registered codes). Distinguish call-error categories, error codes, and business verdicts per D05 R[9]; never infer a category from error prose. Request new codes through the contracts owner, regenerate with `npm run gen:contracts`, and never hand-edit `contracts/generated`.
- **Decision 220 gate on warnings, next steps, and defensive branches.** Add or lengthen a warning, next step, or advice inside a refusal—and the branch that emits it—only when two things are proved: (1) real usage reaches the state, shown by a record (call log, work folder, or trace) rather than code reading alone; and (2) reaching it without the text causes irreversible harm (an action that cannot be undone, a lost result, or a reader left with no way out). When either is missing, delete false wording without replacing it with a longer paragraph and add no branch. Two rules require no proof: programs branch on registered fields and vocabularies rather than prose, and refused parameters always state their path, received value, and allowed values.
- **Role boundary.** The Hub verifies, stores, and deterministically renders results; clients or producers supply model judgments and retain attribution. When fixing the first paragraph a user sees, trace to the layer that actually produced it—a client precheck may never have called the Hub.

## Terminology priority, punctuation, and canonical Chinese terms

Follow the priority hierarchy `Claude official Chinese docs (https://claude.com/docs) > product manual / OpenKM > existing contract vocabulary (contracts/generated)`.

Use curved double quotes `“”` (nested `‘’`) in all Chinese prose, UI, CLI, and reports; retire corner brackets `「」` and `『』`. Address the reader directly as `您` in guides and prompts, and use `用户` for third-person factual records and roles (`permission_role.user` and `producer_kind.human` = `用户`, retiring `成员` and `使用者`); use `管理员` for administrators.

| Concept | Canonical Chinese term | Retired / avoid in user-facing text |
|---|---|---|
| Test environment | `测试环境` / `测试环境状态` | `测试床`, `床位`, `主床`, `床闸`, `自动化测试环境` (`整套环境` instead of `整台`; technical ID `test-bed` stays in code/paths only) |
| Executor | `执行器` | `运行器` (except technical pack IDs such as `runner-workbook`) |
| Test case | `测试用例` / `测试用例的问题` | `原始用例` / `原始用例的问题` (use `用例原句` only for verbatim source text) |
| Test execution & verdicts | `测试执行`; `未执行`, `没有得出结论` | `上机`, `上机验证`, `未运行`, `无结论` |
| Deterministic check vs. review | `检查` / `验证` (programmatic); `审核` / `复核` (review) | `审校`, unmotivated `核对`/`核验`/`校验` drift |
| Open issues & gaps | `未决问题`; `数据缺口` (UI short form `缺资料` only in defined slots) | `待定问题` |
| Skill & workflow | `通用 skill` / `skill`, `工作流` | `通用技能`, `任务包` in end-user/model refusals |
| Spaces vs. teams | `公共空间` (internal id `team`) vs. `团队` | Conflating the shared public space with created teams |
| Retired pack jargon | `自动化用例 Excel`, `重新提交`, `发起运行` | `卷` (`整卷`/`交付卷`/`交卷`/`出卷`), `要求项`, `重交`, `开运行`, `严禁`, `不得`, `至多`, `保住`, `写进` |

## Trace existing return contracts before editing

Inspect main MCP tool declarations and initialization instructions starting from `contracts/src/tools.ts`, receipt assembly and rendering in `hub/server/tools.ts` and `hub/server/text.ts`, the choice of the language in `hub/server/for-model.ts`, and role-based fixes / call-error categories in `hub/server/fix-by-role.ts` and `hub/server/call-error-category.ts`. Hosted components (`/components/<id>/mcp`), the web console, CLI commands, and pack-local tools each have their own contracts and consumers.

Before rewording a refusal, trace the refused value to the package that issued it (for example, a booking identifier originates in the automation-platform component, not the Hub server).

The main MCP returns structured content and two text blocks: the text of the answer, and the whole answer as JSON under a heading line (`modelReferencesText` in `hub/server/text.ts`), by which the tools of the packs find the JSON of a kept answer. A program that calls with `Prefer: return=minimal` gets each sentence in Chinese and in English. When editing such output, inspect which representation callers consume and check the text, the JSON block, and parser compatibility separately. Honor initialization paraphrase rules and label any client-added explanation separately. Verify which audience may receive opening copy, reference data, and credentials so diagnostic logs or user text never cross channels. For new interfaces, choose structured fields and layout from the new consumers' needs.

## Control disclosure and remediation by role

Apply D05 R[3] on every failed read: identify object kind, refusing party, and what the current account may learn. Public-space (`team`), product, and shared business-system content may distinguish `SOURCE_ABSENT` from `SOURCE_NOT_PERMITTED` when established. Another user's personal space and credential/login failures stay neutral (`SOURCE_UNAVAILABLE`), with the real cause recorded only in the administrator call log. Object IDs, paths, references, counts, and remediation hints can also leak existence. For shared business systems, separate an unassigned Hub resource from an external system rejecting the Hub's service account, because different owners fix them. Pass credentials only through contract-designated channels; never echo them into normal replies, logs, or snapshots.

Keep admin suggestions scoped accurately across Hub administration, deployment configuration, and external system permissions. Read-only console pages support inspection; mutation guidance must point to an entry point that role actually owns. State exactly what a running command, form redirect, or accepted tool call proves and nothing beyond it.

## Fix the parameter while preserving the user's original intent

Suppose a user asks to list skills and the Hub's `list_task_packs` receives `kind="plugin"` at `/kind`. Suggesting `workflow` or dropping the filter produces a valid request that answers a different question.

- **Model-facing guidance:** `Use "skill" when the user wants skills. Omit "kind" to list every kind visible to this account.` Return the registered error code, failing path, received value, and allowed values, keeping the protocol spelling `skill`.
- **User-facing reply:** Depends on where the message is rendered. In a Hub opening paragraph, keep the registered call-error category and state the plain fact: `参数无效：请求里的包类型无效，这次查询被拒。` If the client safely re-queried read-only within authorization to match the original intent, report the actual skills found and their visibility scope while honoring paraphrase rules.
- **Verification:** Test both goals (“list skills only” and “list all visible packs”), checking not only schema validity but also the filter applied and the returned set.

## Choose verification proportionate to the change

Verify on temporary data roots, synthetic fixtures, and scripted models. Check user vs. admin visibility in `hub/server/observability.test.ts` and rendered pages under `hub/server/console/*.test.ts`. When model input changes, trace through to the next tool message sent by a supported client; if verification stopped at the Hub response, state that boundary explicitly. Assert protocol fields, reference values, and parser-pinned markers strictly, while allowing equivalent natural Chinese phrasing elsewhere.
