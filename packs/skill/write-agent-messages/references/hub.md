# Using this in Circle Hub

The paths below are from the Hub repository that is under development. A feature in the core, a component, a product pack, a system pack or a workflow pack follows the same rules for the reader and the evidence. The interface that applies is the design model, the contract and the owning pack in this checkout.

## Find the authority first

- Read the terms, where content belongs, and what may be disclosed from `AGENTS.md` and `contracts/model.json`. Read `displayRules` for the display condition that applies. `node tools/show-element.ts D05` shows the read and call rules. `node tools/show-element.ts --vocab <axis>` shows the vocabulary that is registered. A claim, a call refusal and a delivery summary each have their own rule. A new business name or rule goes in the pack that owns it.
- A skill `description` the model reads is one clear English sentence that names the task and the object. A usable shape is "Use this skill to verify that an automated test preserves the original steps and expected results." Prefer that to a long compound clause. A tool or parameter description, and a code comment, are English. Text a member or an administrator reads is Chinese. An enumeration, an error code and a vocabulary label stay the registered ones. A sentence may arrange those values in the reader's language and name the object, the action and the range. Use `labelOf` on the right axis. A protocol or core error uses the registered typed error and code. A pack error uses that pack's code. D05 R[9] separates the category, the code and the business judgment. Keep a category only when it is registered and applies. Do not guess a category from the wording. A new code goes through the contracts owner. After a contract source changes, generate by the project's method. Do not edit a generated file by hand.
- The Hub verifies, stores and presents deterministically. A model's judgment comes from the client or the producer that owns it, and the attribution stays. When changing the member's first paragraph, follow the layer that actually produced that sentence. A client's own check of the input may never have called the Hub.

Decision 220 limits a new warning, a new next step and advice inside a refusal. First find a call log, a work folder or a trace that shows real use reaching this state, then what the member would lose, what action could not be taken back, or where the reader would have no way on. When either is missing, an untrue prompt that is already there can be deleted. The decision still follows registered fields. A refused parameter still answers with the position, the value received and the values allowed.

## How an existing return is read

The main MCP declaration and its initialization text start at `contracts/src/tools.ts`. The receipt and the Chinese rendering start at `hub/server/tools.ts` and `hub/server/text.ts`. A fix that depends on the caller's role is in `hub/server/fix-by-role.ts` and `hub/server/call-error-category.ts`. A component, the console, the CLI and a tool inside a pack each have their own reader.

The main MCP returns both a structured result and text. The closing section marked 供模型引用 carries the identifiers the next step needs. An existing parser takes the receipt back from that fixed marker. When that output changes, see which representation the caller actually used, and check the Chinese first paragraph, the reference data and the parse that has to keep working. Follow the relay rule in the initialization text. An explanation the client adds is attributed to the client. Check who may receive the member's first paragraph, the reference data and a credential, and do not copy another channel into the paragraph or into a diagnostic record. A new interface takes its fields and its layout from its own reader.

## Who may be told, and who can act

Under D05 R[3], first settle the kind of object, which side refused, and what this account is allowed to know. When the fact is established, 公共空间 content and product material can distinguish absent from not permitted. Another member's personal space, and a credential or login failure that must stay neutral, stay neutral for the caller. The identity, path, reference, total or remedy of a private object can also show that it exists. On a shared business system, a Hub resource that was not assigned and an external system that rejected the Hub's account are handled by different people. A cause that the rule keeps for an administrator goes only into the administration record that may hold it. A credential goes only through the channel the contract names. Do not copy it into ordinary text, a log or a snapshot.

Use the distinction the project already has. A member reads 公共空间. The internal identity stays what the contract passes. 团队 is a team that was created. Advice for an administrator separates Hub administration, deployment configuration and a permission on an external system. A read-only page can be used to check. A change names the administration entry that role actually has. A command that ran, a form that moved on, and a tool that accepted a request each say only what that result can show.

## Fix the parameter, and still do the original thing

The member wants the skills listed. `list_task_packs` received `kind="plugin"`. The error is at `/kind`. A repair that only says to send `workflow`, or to drop the filter, makes a legal request and answers a different question.

- The note for the model can say "Use this when the member wants skills. Omit `kind` to list every kind this account can see." Return the registered code, the field position and the allowed values. The allowed values are the whole `pack_kind` axis: product, workflow, system, skill.
- What the member reads, when the Hub writes the first paragraph, keeps the registered category and the values that were allowed. The sentence is 参数无效：/kind 收到的是 "plugin"；允许的取值只有 product、workflow、system、skill. When the client has already repeated the read inside the authorization and matched the member's intent, the final answer can report the skills that were found and who can see them. Follow the relay rule of the current interface.
- Check both goals: skills only, and every pack this account can see. A request that validates is not enough. Check the filter that was used and the set that came back.

## Check at the size of the change

Check the current behaviour on a temporary environment, synthetic material and a scripted model. `hub/server/observability.test.ts` shows what a member and an administrator can see. The test of the matching page under `hub/server/console/` shows the text a person sees. When the model's input changes, follow the tool message the supported client sends on the next turn. When the check stops at the Hub's return, say so. A protocol field, a reference and text that a parser depends on are checked exactly. Ordinary Chinese may be reworded to the same meaning.
