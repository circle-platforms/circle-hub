# plan-ir@1 fields (the plan file written at script writing; generated from plan-ir.schema.json and tables/plan-ir-notes.json; * is required; the text after — is the note for that field)

schema*: fixed as "plan-ir@1" — Write this value. check-plan.ts and the submit tool then read the file as plan-ir@1, and the program lowers it to the shape the Hub accepts.
item*: string (non-empty) — The item id of this case (the id in items/<n>.json).
handling*: "handled" | "skipped" — handled: write the plan. skipped: do not write this case; write reason and do not write the plan body.
reason: string (non-empty) — When handling is skipped: why this case is not written.
text: string (non-empty) — One sentence about this plan. When it is omitted, the program fills a fixed sentence.
address_bindings: object — Name each test-environment address this plan uses. The key uses only letters, digits and underscores. Write ${addr:<name>} in a command, an assertion or an expectation. Lowering replaces it with the chosen address. Do not write an inventory address into the plan directly.:
  <name>: object:
    role*: "dut_interface" | "backend_server" | "client_host" | "leased_ip" | "custom" — Where to choose the address. dut_interface: an interface address of a device whose type is load-balancer. backend_server: an interface address of a device whose type is server, or a service address the inventory records on such a device. client_host: an interface address of a device whose type is neither load-balancer nor console. leased_ip: the smallest address of the test environment this booking holds. custom: do not choose; use the address written in literal. When the first three have more than one candidate, take the first by seat order in the runtime profile, then device name, then address.
    family*: "ipv4" | "ipv6" — Address family.
    device: string (non-empty) — Choose only from the inventory device with this name.
    same_subnet_as: string (non-empty) — The name of another address: choose an address on its subnet.
    exclude_seats: list, each item string (non-empty) — Do not choose from inventory devices with these names.
    literal: string (non-empty) — When role is custom: the address as written. This is the only place for an address that is not in the test-environment inventory.
    author_case_literal: string (non-empty) — The author's original address in the original case for this name. It is recorded in replacements only when the chosen address differs and a command parameter or keyword uses this name. An unused name is not recorded.
cleanup_mode: "auto" | "none" | "manual" — Omitted means auto. auto: the program appends cleanup, in reverse, for configuration-changing device commands, using the inverse the product declares. check-plan.ts names a command whose inverse cannot be derived and which the runner does not clear when it closes. none: this plan declares that it has no change to clean up, and a configuration command that needs cleanup is refused. manual: cleanup is only manual_cleanup_blocks. A read-only command, a command whose inverse the rules can derive, and a command the runner clears cannot use it.
manual_cleanup_blocks: list — When cleanup_mode is manual: each item is one cleanup., each item:
  step_or_block_id*: string (non-empty) — The id of the step or block being cleaned up.
  call*: object — The call that runs at cleanup.:
    object*: string (non-empty)
    method*: string (non-empty)
    args*: list, each item string
    keywords*: object; other keys' values: string | integer (0..)
  description: string (non-empty)
  author_step_refs: list (at least 1 item), each item string (non-empty)
  precondition_locator: Quotation locator (written at the end) — When this cleanup is the inverse of an added precondition, where that precondition came from.
  reason*: string (non-empty)
  rationale*: string (non-empty)
slot_bindings: list — Which assertions carry out each expectation in the recomposition record. When omitted, the program lists every expectation from that record and attaches no assertion., each item:
  slot*: string (non-empty) — The expectation id (slot_id in expected_results.slots of the recomposition record).
  assertions*: list (at least 1 item), each item string (non-empty) — The ids of the assertions that carry out this expectation.
steps: list — Steps in the linear form, paired with expects. Not read when blocks is present., each item:
  id: string (non-empty)
  object*: string (non-empty)
  method*: string (non-empty)
  args*: list, each item string
  keywords*: same as plan-ir.manual_cleanup_blocks[].call.keywords
  description: string (non-empty)
  author_step_refs: list (at least 1 item, at most 32 items), each item string (non-empty)
  precondition_locator: Quotation locator (written at the end) — When this step was added as a precondition, where it came from. After lowering this is precondition_source; see the plan field list.
expects: list — Expectations in the linear form, paired with steps. Not read when blocks is present., each item:
  id: string (non-empty)
  op: "not_found"
  after*: integer (1..) — Check after the nth command that produces output, counting from 1. A wait does not count.
  text: string (non-empty) — The text to find in the output. When omitted, use the verbatim text the locator cuts out.
  locator*: Quotation locator (written at the end)
  basis: "model_judgment"
  rationale: string (non-empty)
blocks: list — The block form. When it is present, lowering uses it. Required and optional fields of each kind are contract-lookup.ts --block <种类>. That answer is the shape after lowering. This file differs in three places: a quotation is locator, not quote; an address is ${addr:<name>}; do not write cleanup unless cleanup_mode is manual., each item:
  id*: string (non-empty)
  kind*: "CONFIG" | "OBSERVE_ASSERT" | "OBSERVE_ONLY" | "CAPTURE" | "SELECT_CELL" | "CAPTURE_COMPARE" | "EXPECT_FROM" | "SLEEP" | "STEP" | "RESTORE_FROM"
  description: string (non-empty)
  author_step_refs: same as plan-ir.steps[].author_step_refs
  call: object:
    object*: string (non-empty)
    method*: string (non-empty)
    args*: list, each item string
    keywords*: same as plan-ir.manual_cleanup_blocks[].call.keywords
  output: string (non-empty)
  register: string (non-empty)
  input_register: string (non-empty)
  from: string (non-empty)
  for: string (non-empty)
  expected_from: string (non-empty)
  left: string (non-empty)
  right: string (non-empty)
  relation: string (non-empty)
  op: string (non-empty)
  locator: Quotation locator (written at the end) — Where this block's quotation is. After lowering this is the block's quote.
  expectation: string (non-empty)
  criterion: string (non-empty)
  table: object:
    format*: string (non-empty)
    separator*: string
    columns*: integer (1..)
    header*: boolean
  column: integer (1..)
  select: object; other keys allowed
  assertions: list, each item:
    id*: string (non-empty)
    output*: string (non-empty)
    op*: string (non-empty)
    literal: string (non-empty) — The text to check in the output. When omitted, use the verbatim text the locator cuts out.
    count: integer (1..)
    expectation*: string (non-empty)
    locator*: Quotation locator (written at the end) — Where this assertion's quotation is. After lowering this is the assertion's quote.
    criterion: string (non-empty)
block_context: object — Preconditions, cause and the answering side of the block form. Each item has the fields of block_context in the plan field list. Each quotation is locator.:
  preconditions: list, each item:
    object; other keys allowed
  causal_links: list, each item:
    object; other keys allowed
  responders: list, each item:
    object; other keys allowed
criteria: list — Checkpoints the writing model sets for an author expectation that has no literal. The fields are those of criteria in the plan field list. A quotation is locator. The program fills scope_root., each item:
  id*: string (non-empty)
  expectation*: string (non-empty)
  locator*: same as plan-ir.expects[].locator
  kind*: "literal" | "count" | "capture_relation"
  operator*: string (non-empty)
  literal: string (non-empty)
  count: integer (1..)
  relation: string (non-empty)
  rationale*: string (non-empty)
obligations: list — The same as obligations in the plan field list., each item:
  object; other keys allowed

## Quotation locator
one of — Where the quotation is. The program cuts the verbatim text from it. Do not copy the quotation into the plan. Two forms: a reference plus an optional line range and character span, or the id of a sentence in the recomposition record plus an optional character span.
  · shape 1: object:
    reference*: string (non-empty) — A reference in the material this run froze: a reference of an expectation node or a sentence in items/<n>.json, or a tree: reference in the brief or in the output of cmd-lookup.ts.
    line_range: list (at least 2 items, at most 2 items), each item integer (1..) — [start, end]: take only those lines of the referenced text, counting from 1, both ends included.
    span: list (at least 2 items, at most 2 items), each item integer (0..) — [start, end]: then take only those characters, counting from 0, start included and end excluded.
  · shape 2: object:
    atom_id*: string (non-empty) — The id of a sentence of this case (an id in atoms of items/<n>.json, such as a2).
    span: same as quoteLocator (shape 1).span
