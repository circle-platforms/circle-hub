# Plan fields (generated from slots.schema.json; * is required; the text after — is the schema description of the field)

## plan slot of 条目: 1 to 1 statements; the statement data:
bucket*: string (non-empty)
blocks*: list (at most 256 items), each item:
  one of
    · kind="CONFIG": object:
      id*: string (non-empty)
      kind*: fixed as "CONFIG"
      call*: object:
        object*: string (non-empty)
        method*: string (non-empty)
        args*: list, each item string
        keywords*: object; other keys' values: string | integer (0..)
      cleanup: boolean — true marks the step as the trailing cleanup section. Put there only a configuration change that is not read-only, is not netted out in the body, and is not covered by the runner automatic cleanup in contract.cleanup. Run the inverse the product declares, in reverse order. Do not guess it from the wording. A command the executor runs when it closes, such as a save, must not be cleanup:true.
      input_register: string (non-empty)
      author_step_refs: list (at least 1 item, at most 32 items), each item string (non-empty, at most 64 characters) — Ids of the author steps this block carries out. Omit it when the block carries out none. Write the action atom ids from this case's recomposition record (kind action in the atoms of items/<n>.json, for example ["a2"] or ["a2", "a3"]), not ordinals. Every author action needs at least one block that names its id; check-plan refuses and names the one that has none. Fidelity locates the step by this id. An id that does not exist is named and refused when the fidelity brief is built. It does not change what the command means.
      description: string (non-empty) — One line of Chinese saying what this block does. It is not a copy of the author step. It is written into workbook column D. One line, no leading or trailing space, and it does not start with =. It is only a label: not a command, an assertion, or the basis of an expectation. The fidelity check does not see it.
    · kind="OBSERVE_ASSERT": object:
      id*: string (non-empty)
      kind*: fixed as "OBSERVE_ASSERT"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      assertions*: list (at least 1 item, at most 64 items), each item:
        id*: string (non-empty)
        output*: string (non-empty)
        op*: string (non-empty)
        literal*: string (non-empty)
        count: integer (1..)
        quote*: object:
          reference*: string (non-empty)
          text*: string (non-empty)
        expectation*: string (non-empty)
        criterion: string (non-empty) — Id of the typed criterion in criteria[] that holds your own checkpoint for this author expectation. Write it only when the expectation node carries no literal declaration. The checkpoint is a model judgment, status 未确认, decided by the device run; no independent review is needed and none is started. The criterion's quote, operator and literal (or count, or relation) must equal this assertion's.
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="OBSERVE_ONLY": object:
      id*: string (non-empty)
      kind*: fixed as "OBSERVE_ONLY"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="CAPTURE": object:
      id*: string (non-empty)
      kind*: fixed as "CAPTURE"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      register*: string (non-empty)
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="SELECT_CELL": object:
      id*: string (non-empty)
      kind*: fixed as "SELECT_CELL"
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
        · shape 1: object:
          row*: integer (1..)
        · shape 2: object:
          where*: list (at least 1 item), each item:
            column*: integer (1..)
            value*: string
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="CAPTURE_COMPARE": object:
      id*: string (non-empty)
      kind*: fixed as "CAPTURE_COMPARE"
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
      kind*: fixed as "EXPECT_FROM"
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
      kind*: fixed as "SLEEP"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="STEP": object:
      id*: string (non-empty)
      kind*: fixed as "STEP"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      output: string (non-empty)
      register: string (non-empty)
      cleanup: same as plan.data.blocks[] (kind="CONFIG").cleanup
      input_register: string (non-empty)
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="RESTORE_FROM": object:
      id*: string (non-empty)
      kind*: fixed as "RESTORE_FROM"
      call*: same as plan.data.blocks[] (kind="CONFIG").call
      register*: string (non-empty)
      for*: string (non-empty)
      author_step_refs: same as plan.data.blocks[] (kind="CONFIG").author_step_refs
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="OBSERVE_DIST": object:
      id*: string (non-empty)
      kind*: fixed as "OBSERVE_DIST"
      payload*: object; other keys allowed
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="OBSERVE_MEMBER": object:
      id*: string (non-empty)
      kind*: fixed as "OBSERVE_MEMBER"
      payload*: same as plan.data.blocks[] (kind="OBSERVE_DIST").payload
      description: same as plan.data.blocks[] (kind="CONFIG").description
    · kind="OBSERVE_EXIT": object:
      id*: string (non-empty)
      kind*: fixed as "OBSERVE_EXIT"
      payload*: same as plan.data.blocks[] (kind="OBSERVE_DIST").payload
      description: same as plan.data.blocks[] (kind="CONFIG").description
steps*: list, each item:
  object*: string (non-empty)
  method*: string (non-empty)
  args*: list, each item string
  keywords*: same as plan.data.blocks[] (kind="CONFIG").call.keywords
  cleanup: same as plan.data.blocks[] (kind="CONFIG").cleanup
  precondition_source: object — Where a precondition step came from, optional. When this step was added from the manual or an example so the author command or the trigger can take effect, including its cleanup:true inverse, and the recomposition preconditions do not list it, write the reference and the verbatim text of the locked knowledge/ manual passage or example. The Hub checks the quotation and lists it as a fidelity exemption.:
    reference*: string (non-empty)
    text*: string (non-empty)
  author_step_refs: list (at least 1 item, at most 32 items), each item string (non-empty, at most 64 characters) — Ids of the author steps this step carries out. Omit it when the step carries out none. Write the action atom ids from this case's recomposition record (kind action in the atoms of items/<n>.json, for example ["a2"] or ["a2", "a3"]), not ordinals. Every author action needs at least one step that names its id; check-plan refuses and names the one that has none. An id that does not exist is named and refused when the fidelity brief is built. It does not change what the command means.
  description: string (non-empty) — One sentence of what this step does. It is written into workbook column D, and the run report shows the step by it.
expects*: list, each item:
  text*: string (non-empty)
  quote*: object:
    reference*: string (non-empty)
    text*: string (non-empty)
  after*: integer (1..)
  op: "not_found" — Use not_found to check absence; omit it to retain the existing found check
  basis: "model_judgment" — When model_judgment is declared, text is the observable device check the model chose. When it is omitted, the quotation-fragment rule stays.
  rationale: string (non-empty) — A non-empty reason for model_judgment. The declaration is a model judgment. The Hub does not assert that its meaning is correct.
replacements*: list, each item:
  case*: string (non-empty)
  bed*: string (non-empty)
command_identities: list — Optional declaration of command identity. Usually omit it. The Hub parses CommandIdentity from the full device command line of steps against the locked tree, and does not ask the model for a type. If it is declared, commands_known checks each item's shape and compares the set with the identities the Hub parsed. A difference is a violation. A declaration does not replace the parse., each item:
  object; other keys allowed
block_context: object:
  preconditions*: list, each item:
    id*: string (non-empty)
    state*: "present" | "absent" | "unmet"
    for*: string (non-empty)
    established_by*: list, each item string (non-empty)
    quote*: same as plan.data.blocks[] (kind="OBSERVE_ASSERT").assertions[].quote
    missing: string (non-empty)
    next_action: string (non-empty)
  causal_links*: list, each item:
    from*: string (non-empty)
    to*: string (non-empty)
    quote*: same as plan.data.blocks[] (kind="OBSERVE_ASSERT").assertions[].quote
  responders*: list — Who answers the request a host-command observation sends. One row per host observation block; every row's output must be the id of an observation block of this plan., each item:
    output*: string (non-empty) — The id of the observation block this row explains: a blocks[].id of a block that returns device text (OBSERVE_ASSERT, OBSERVE_ONLY, CAPTURE, EXPECT_FROM, or a STEP that declares output). It is never a register name (the register of a CAPTURE or STEP is only the name its text is saved under), never the name of a selected cell and never a device name.
    kind*: "device" | "fixture" | "bed_service" | "undetermined" — Who answers: device (a frozen environment seat), fixture (an earlier step block of this plan), bed_service (a service declared in the frozen environment inventory) or undetermined (not known yet; also write missing and next_action).
    ref*: string (non-empty) — Identifies the answerer, by kind. device: one frozen runtime-profile device identity, exactly one of profile.seats[].device (not an executor object name and not a block id). fixture: the id of an earlier step block of this plan that provides the answer. bed_service: the host of a service of the frozen environment inventory (services[].host). undetermined: any non-empty text.
    quote*: object — Verbatim source text that grounds the answerer; copy reference and text from the source.:
      reference*: string (non-empty)
      text*: string (non-empty)
    missing: string (non-empty) — Only for kind=undetermined: the fact that is missing.
    next_action: string (non-empty) — Only for kind=undetermined: the next step that would settle it.
criteria: list (at most 128 items) — Checkpoints you chose yourself for author expectations that carry no literal declaration (the author wrote a sentence, not the text to look for). Each entry is a model judgment, status 未确认: the Hub only checks that quote is the author's expectation word for word, that literal is a single line and that the entry equals its assertion; no independent review is needed and none is started, and the device run decides whether the checkpoint holds. quote: the author's expectation, copied verbatim from the original case. literal (or count, or relation): text the device output can contain. rationale: why you chose it. scope_root: the locked root of the command tree. A criteria_review input is read only when one is bound; leave it unbound., each item:
  id*: string (non-empty)
  expectation*: string (non-empty)
  quote*: same as plan.data.blocks[] (kind="OBSERVE_ASSERT").assertions[].quote
  kind*: "literal" | "count" | "capture_relation"
  operator*: "found" | "not_found" | "abs_found" | "found_times"
  literal: string (non-empty)
  count: integer (1..)
  relation: string (non-empty)
  rationale*: string (non-empty)
  scope_root*: string (non-empty)
obligations: list (at most 128 items), each item:
  expectation*: string (non-empty)
  status*: "asserted" | "unmet"
  assertions*: list, each item string (non-empty)
  missing: string (non-empty)
  next_action: string (non-empty)
recomposition: object:
  receipt*: string (non-empty)
  record_sha256: string (at least 64 characters, at most 64 characters) — The 64 lowercase hex digits of sha256 over the canonical JSON of this case's recomposition record (late.json items[].late.recomposition.record_sha256). Required when the record is bound after the run started: the plan is checked against it, not against the receipt, which changes whenever another case of the same recompose run is accepted
  case_id*: string (non-empty)
  slots*: list, each item:
    slot*: string (non-empty)
    assertions*: list (at least 1 item), each item string (non-empty)
  rebindings*: list, each item:
    slot*: string (non-empty)
    from*: string (non-empty)
    to*: string (non-empty)
    authority: string (non-empty)
    source_of_value: string (non-empty)
fidelity: object:
  brief_sha256*: string (at least 64 characters, at most 64 characters)
  steps*: list (at least 1 item, at most 256 items), each item:
    n*: string (non-empty, at most 64 characters)
    verdict*: "preserved" | "changed" | "unrealized"
    step_indices*: list (at most 256 items), each item integer (1..)
    rationale*: string (non-empty, at most 4096 characters)
    model_judgment: object:
      status*: fixed as "未确认"
      decided_by*: fixed as "模型"
      model_version*: string (non-empty, at most 128 characters)
      task*: "match" | "choice" | "sequence"
      choice*: string (non-empty, at most 128 characters)
      confidence*: number (0..1) | null
      gate: object:
        action*: "pass" | "review" | "reject"
        reason: string (at most 512 characters)
      request_sha256: string (at least 64 characters, at most 64 characters)
  disclosure*: string (non-empty, at most 8192 characters)
  model_disclosure: object:
    status*: fixed as "未确认"
    decided_by*: fixed as "模型"
    model_version*: same as plan.data.fidelity.steps[].model_judgment.model_version
    request_sha256: same as plan.data.fidelity.steps[].model_judgment.request_sha256
    prompt_version: string (non-empty, at most 128 characters)
    review_required_steps: list (at most 256 items), each item string (non-empty, at most 64 characters)
