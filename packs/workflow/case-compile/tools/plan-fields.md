# Plan fields (generated from slots.schema.json; * = required; "—" introduces the schema description)

## item slot plan: 1..1 statements; data:
bucket*: string (non-empty)
blocks*: array (maxItems 256), items:
  one of
    · kind="CONFIG": object:
      id*: string (non-empty)
      kind*: const "CONFIG"
      call*: object:
        object*: string (non-empty)
        method*: string (non-empty)
        args*: array of string
        keywords*: object; other keys: string | integer (0..)
      cleanup: boolean — Only in the lowered plan; a plan-ir@1 draft has no cleanup field, because the program writes the undo of device commands. True marks a step as trailing cleanup. Use only for non-read-only config changes not offset in the main body and not covered by contract.cleanup auto-cleanup, in reverse product-declared undo order; don't guess undo commands from prose, and don't mark executor tail commands such as save as cleanup:true.
      input_register: string (non-empty)
      author_step_refs: array (minItems 1, maxItems 32) of string (non-empty, maxLength 64) — List of test-step atom IDs implemented by this block (omit if this block implements no test step): use action atom IDs from items/<n>.json (such as ["a2"] or ["a2", "a3"]), not step indices. Every action atom needs at least one block referencing its ID or check-plan rejects it; unknown IDs are rejected when building the fidelity brief. Does not change command semantics.
      description: string (non-empty) — Single-line Chinese summary of what this block does (not copied verbatim from test steps), written to workbook column D: single line, no leading/trailing whitespace, must not start with '='. Informational only—not a command, assertion, or expectation basis, and hidden from scenario fidelity audit.
    · kind="OBSERVE_ASSERT": object:
      id*: string (non-empty)
      kind*: const "OBSERVE_ASSERT"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      assertions*: array (minItems 1, maxItems 64), items:
        id*: string (non-empty)
        output*: string (non-empty)
        op*: string (non-empty)
        literal*: string (non-empty)
        count: integer (1..) — With op found_times: the check passes when the text occurs exactly this many times in the whole output, counted without overlap. The output of a device command or a shell command begins with the echo of the command, and the text is counted there too; what a script printed has no echo.
        min: integer (0..) — With op number_before or number_after, and max with it: the check passes when a number from min to max, both included, stands directly before or after the literal somewhere in the output, with blanks between them or none.
        max: integer (0..)
        quote*: object:
          reference*: string (non-empty)
          text*: string (non-empty)
        expectation*: string (non-empty)
        criterion: string (non-empty) — Id of the typed criterion in criteria[] that holds your own checkpoint for this author expectation. Write it only when the expectation node carries no literal declaration. The checkpoint carries unconfirmed model-judgment status (unconfirmed). The executor checks only the assertion: a value that stands in rationale or description is checked by nobody, and nobody reads the output of a case that passed. No independent review is started unless criteria_review is explicitly bound. The criterion's quote and operator must equal this assertion's, and so must its literal, count, min, max and relation where the assertion has them.
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="OBSERVE_ONLY": object:
      id*: string (non-empty)
      kind*: const "OBSERVE_ONLY"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="CAPTURE": object:
      id*: string (non-empty)
      kind*: const "CAPTURE"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      register*: string (non-empty)
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="SELECT_CELL": object:
      id*: string (non-empty)
      kind*: const "SELECT_CELL"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      from*: string (non-empty)
      register*: string (non-empty)
      table*: object:
        format*: "delimited" | "key_value"
        separator*: string
        columns*: integer (1..)
        header*: boolean
      column*: integer (1..)
      select*: one of
        · variant 1: object:
          row*: integer (1..)
        · variant 2: object:
          where*: array (minItems 1), items:
            column*: integer (1..)
            value*: string
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="CAPTURE_COMPARE": object:
      id*: string (non-empty)
      kind*: const "CAPTURE_COMPARE"
      left*: string (non-empty)
      right*: string (non-empty)
      relation*: string (non-empty)
      output*: string (non-empty)
      quote*: same as plan.data.blocks[] (kind="OBSERVE_ASSERT").assertions[].quote
      expectation*: string (non-empty)
      criterion: same as plan.data.blocks[] (kind="OBSERVE_ASSERT").assertions[].criterion
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="EXPECT_FROM": object:
      id*: string (non-empty)
      kind*: const "EXPECT_FROM"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      expected_from*: string (non-empty)
      op*: string (non-empty)
      output*: string (non-empty)
      quote*: same as plan.data.blocks[] (kind="OBSERVE_ASSERT").assertions[].quote
      expectation*: string (non-empty)
      criterion: same as plan.data.blocks[] (kind="OBSERVE_ASSERT").assertions[].criterion
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="SLEEP": object:
      id*: string (non-empty)
      kind*: const "SLEEP"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="STEP": object:
      id*: string (non-empty)
      kind*: const "STEP"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      output: string (non-empty)
      register: string (non-empty)
      cleanup: same as plan.data.blocks[] (kind="CONFIG").cleanup
      input_register: string (non-empty)
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="RESTORE_FROM": object:
      id*: string (non-empty)
      kind*: const "RESTORE_FROM"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      register*: string (non-empty)
      for*: string (non-empty)
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="OBSERVE_DIST": object:
      id*: string (non-empty)
      kind*: const "OBSERVE_DIST"
      payload*: object; additional keys allowed
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="OBSERVE_MEMBER": object:
      id*: string (non-empty)
      kind*: const "OBSERVE_MEMBER"
      payload*: same as plan.data.blocks[] (kind="OBSERVE_DIST").payload
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="OBSERVE_EXIT": object:
      id*: string (non-empty)
      kind*: const "OBSERVE_EXIT"
      payload*: same as plan.data.blocks[] (kind="OBSERVE_DIST").payload
      description: same as plan.data.blocks[] (kind="CONFIG").description
steps*: array, items:
  object*: string (non-empty)
  method*: string (non-empty)
  args*: array of string
  keywords*: same as plan.data.blocks[] (kind="CONFIG").call.keywords
  cleanup: boolean — Set true to mark a step as trailing cleanup. Use only for non-read-only config changes not offset in the main body and not covered by contract.cleanup auto-cleanup, in reverse product-declared undo order; don't guess undo commands from prose, and don't mark executor tail commands such as save as cleanup:true.
  precondition_source: object — Optional source grounding for an added prerequisite step (including its paired cleanup:true undo) needed for test-case commands or triggers to work when not already listed in recomposition preconditions. Supply the locked knowledge/ manual or example reference and verbatim quote so Hub can verify it and exempt it in scenario fidelity audit.:
    reference*: string (non-empty)
    text*: string (non-empty)
  author_step_refs: array (minItems 1, maxItems 32) of string (non-empty, maxLength 64) — List of test-step atom IDs implemented by this step (omit if this step implements no test step): use action atom IDs from items/<n>.json (such as ["a2"] or ["a2", "a3"]), not step indices. Every action atom needs at least one step referencing its ID or check-plan rejects it; unknown IDs are rejected when building the fidelity brief. Does not change command semantics.
  description: string (non-empty) — Single-line Chinese summary of what this step does, written to workbook column D and displayed in execution reports.
expects*: array, items:
  text*: string (non-empty)
  quote*: object:
    reference*: string (non-empty)
    text*: string (non-empty)
  after*: integer (1..)
  op: "not_found" | "equals" | "found_times" | "number_before" | "number_after" — Omitted: the text is found. not_found: it is absent. equals: it is the whole output. found_times, with count: it stands in the output exactly that many times. number_before or number_after, with min and max: a number from min to max stands directly before or after it. An op that the executor of the run does not carry out is refused
  count: integer (1..) — Only with op found_times: the text stands exactly this many times in the output, counted without overlap
  min: integer (0..) — Only with op number_before or number_after, and max with it. Both belong to the range, and blanks may stand between the number and the text
  max: integer (0..)
  basis: "model_judgment" — When set to model_judgment, text is an observable device-output string chosen by the model; omit to enforce the verbatim quote-substring rule.
  rationale: string (non-empty) — Non-empty rationale for model_judgment; declares this is a model judgment and Hub does not assert semantic correctness.
replacements*: array, items:
  case*: string (non-empty)
  bed*: string (non-empty)
command_identities: array — Optional model-declared command identities; normally omit. Hub parses CommandIdentity directly from complete device command lines in steps against the locked command tree. If supplied, commands_known checks every entry and requires exact set equality with Hub's parsed identities, flagging any mismatch as a violation; declarations never replace parsing., items:
  object; additional keys allowed
block_context: object:
  preconditions*: array, items:
    id*: string (non-empty)
    state*: "present" | "absent" | "unmet"
    for*: string (non-empty)
    established_by*: array of string (non-empty)
    quote*: same as plan.data.blocks[] (kind="OBSERVE_ASSERT").assertions[].quote
    missing: string (non-empty)
    next_action: string (non-empty)
  causal_links*: array, items:
    from*: string (non-empty)
    to*: string (non-empty)
    quote*: same as plan.data.blocks[] (kind="OBSERVE_ASSERT").assertions[].quote
  responders*: array — Who answers the request a host-command observation sends. One row per host observation block; every row's output must be the id of an observation block of this plan., items:
    output*: string (non-empty) — The id of the observation block this row explains: a blocks[].id of a block that returns device text (OBSERVE_ASSERT, OBSERVE_ONLY, CAPTURE, EXPECT_FROM, or a STEP that declares output). It is never a register name (the register of a CAPTURE or STEP is only the name its text is saved under), never the name of a selected cell and never a device name.
    kind*: "device" | "fixture" | "bed_service" | "undetermined" — Who answers: device (a frozen environment seat), fixture (an earlier step block of this plan), bed_service (a service declared in the frozen environment inventory) or undetermined (not known yet; also write missing and next_action).
    ref*: string (non-empty) — Identifies the answerer, by kind. device: one frozen runtime-profile device identity, exactly one of profile.seats[].device (not an executor object name and not a block id). fixture: the id of an earlier step block of this plan that provides the answer. bed_service: the host of a service of the frozen environment inventory (services[].host). undetermined: any non-empty text.
    quote*: object — Verbatim source text that grounds the answerer; copy reference and text from the source.:
      reference*: string (non-empty)
      text*: string (non-empty)
    missing: string (non-empty) — Only for kind=undetermined: the fact that is missing.
    next_action: string (non-empty) — Only for kind=undetermined: the next step that would settle it.
criteria: array (maxItems 128) — Checkpoints you chose yourself for author expectations that carry no literal declaration (the author wrote a sentence, not the text to look for). Each entry is an unconfirmed model judgment (status unconfirmed): the executor checks only the assertion, a value that stands in rationale or description is checked by nobody, and nobody reads the output of a case that passed. Leave criteria_review unbound unless an independent review is explicitly requested. The Hub checks that quote is the author's expectation word for word, that literal is a single line, and that the entry equals its assertion. literal: text the device output can contain. kind: count for op found_times, with literal and count; capture_relation for a check against a captured value; otherwise literal. rationale: why you chose it. scope_root: the locked root of the command tree., items:
  id*: string (non-empty)
  expectation*: string (non-empty)
  quote*: same as plan.data.blocks[] (kind="OBSERVE_ASSERT").assertions[].quote
  kind*: "literal" | "count" | "capture_relation"
  operator*: "found" | "not_found" | "abs_found" | "found_times" | "number_before" | "number_after" | "equals"
  literal: string (non-empty)
  count: integer (1..)
  min: integer (0..)
  max: integer (0..)
  relation: string (non-empty)
  rationale*: string (non-empty)
  scope_root*: string (non-empty)
obligations: array (maxItems 128), items:
  expectation*: string (non-empty)
  status*: "asserted" | "unmet" — asserted: the assertions named here show this expected result. unmet: none does; the Hub then leaves the case undecided, so check-plan.ts refuses the plan, and the case is handed in with handling skipped and its reason.
  assertions*: array of string (non-empty)
  missing: string (non-empty) — Only with status unmet.
  next_action: string (non-empty) — Only with status unmet.
recomposition: object:
  receipt*: string (non-empty)
  record_sha256: string (minLength 64, maxLength 64) — The 64 lowercase hex digits of sha256 over the canonical JSON of this case's recomposition record (late.json items[].late.recomposition.record_sha256). Required when the record is bound after the run started: the plan is checked against it, not against the receipt, which changes whenever another case of the same recompose run is accepted
  case_id*: string (non-empty)
  slots*: array, items:
    slot*: string (non-empty)
    assertions*: array (minItems 1) of string (non-empty)
  rebindings*: array, items:
    slot*: string (non-empty)
    from*: string (non-empty)
    to*: string (non-empty)
    authority: string (non-empty)
    source_of_value: string (non-empty)
fidelity: object:
  brief_sha256*: string (minLength 64, maxLength 64)
  steps*: array (minItems 1, maxItems 256), items:
    n*: string (non-empty, maxLength 64)
    verdict*: "preserved" | "changed" | "unrealized"
    step_indices*: array (maxItems 256) of integer (1..)
    rationale*: string (non-empty, maxLength 4096)
    model_judgment: object:
      status*: "unconfirmed" | "未确认"
      decided_by*: "model" | "模型"
      model_version*: string (non-empty, maxLength 128)
      task*: "match" | "choice" | "sequence"
      choice*: string (non-empty, maxLength 128)
      confidence*: number (0..1) | null
      gate: object:
        action*: "pass" | "review" | "reject"
        reason: string (maxLength 512)
      request_sha256: string (minLength 64, maxLength 64)
  disclosure*: string (non-empty, maxLength 8192)
  model_disclosure: object:
    status*: same as plan.data.fidelity.steps[].model_judgment.status
    decided_by*: same as plan.data.fidelity.steps[].model_judgment.decided_by
    model_version*: same as plan.data.fidelity.steps[].model_judgment.model_version
    request_sha256: same as plan.data.fidelity.steps[].model_judgment.request_sha256
    prompt_version: string (non-empty, maxLength 128)
    review_required_steps: array (maxItems 256) of string (non-empty, maxLength 64)
execution_requirements: array (minItems 1), items:
  after*: integer (1..)
  expectation*: string (non-empty)
  criterion*: string (non-empty)
scripts: array (minItems 1, maxItems 16) — Python scripts of this case, run on a test host by a step that names one (`run_python`). Each stands in the workbook's sheet of scripts as written here; a script may import another one of the case., items:
  name*: string (minLength 4) — File name: letters, digits, `_` and `-`, ending in `.py`.
  purpose*: string (non-empty, maxLength 200) — One line for the readers of the workbook: what the script does.
  program*: string (non-empty) — The whole program, for Python 3 with its standard library. It takes addresses, ports and counts as arguments, prints what the checks look for, and exits with 0 when it ran as meant.
