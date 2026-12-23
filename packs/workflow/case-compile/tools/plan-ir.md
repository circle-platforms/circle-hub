# plan-ir@1 fields (authoring IR; generated from plan-ir.schema.json and tables/plan-ir-notes.json; * = required; "—" introduces the field description)

schema*: const "plan-ir@1" — Set this value so check-plan.ts and submit tools read the file as plan-ir@1 and lower it to the Hub submission shape
item*: string (non-empty) — Item ID of this test case (id in items/<n>.json)
handling*: "handled" | "skipped" — handled: write the plan; skipped: skip this test case, supply reason, and omit plan content
reason: string (non-empty) — Required when handling is skipped: why this test case is skipped
text: string (non-empty) — One-sentence summary of this plan; if omitted, the tool fills a default line
address_bindings: object — Name each test-environment address used in the plan here (keys use letters, digits, and underscores only), then reference ${addr:<key>} in commands, assertions, and expectations so lowering substitutes the selected address; don't hardcode inventory addresses directly in the plan:
  <name>: object:
    role*: "dut_interface" | "backend_server" | "client_host" | "leased_ip" | "custom" — Where to select the address. dut_interface: interface IP of a load-balancer device in the inventory; backend_server: interface IP of a server device, or the IP of a service registered in the inventory, whatever device hosts it; client_host: interface IP of a device whose type is neither load-balancer nor console; leased_ip: lowest leased IP of the booked test environment; custom: don't select—use literal directly. When several candidates match one of the first three roles, an address on a segment of a device under test comes before the others; then runtime-profile seat order, device name and ascending address decide
    family*: "ipv4" | "ipv6" — Address family
    device: string (non-empty) — Restrict selection to this device name from the inventory
    subnet: string (non-empty) — Take an address on this subnet, written as the brief lists the segments of the test environment, such as 192.0.2.0/24
    same_subnet_as: string (non-empty) — Key of another address binding: take an address on the same subnet. Bindings linked this way are chosen together, on a subnet on which each of them has an address
    exclude_seats: array of string (non-empty) — Exclude these inventory device names from selection
    literal: string (non-empty) — Required when role is custom: the address itself. An address that is neither in the inventory nor in 2001:db8::/32 may also stand directly in a command or an assertion
    author_case_literal: string (non-empty) — Author's original address from the test case that this binding stands for. The program records the change
    service: object — Optional when role is backend_server: restrict selection to the registered service (proto and port) in the test-environment inventory; rejected if no address or multiple distinct addresses match:
      proto*: "tcp" | "udp" — Service transport protocol
      port*: integer (1..65535) — Service port
      name: string (non-empty) — Name the service has in the inventory; narrows the match when several services share a protocol and port
      application: string (non-empty) — Application protocol the service has in the inventory (for example ftp); narrows the match when several services share a protocol and port
cleanup_mode: "auto" | "none" | "manual" — Defaults to auto when omitted. auto: the program appends the undo of every state-changing device command in reverse order, from the undo rules the product declares; what the executor clears by itself needs none. none: the plan changes nothing that needs an undo (rejected if it does). manual: the same as auto, and manual_cleanup_blocks supplies the undo of the commands whose undo command has more than one form in the locked tree
manual_cleanup_blocks: array — Used with cleanup_mode manual: one entry for each command whose undo command has more than one form in the locked tree. Leave out what auto derives, read-only commands and what the executor clears; those are rejected here, items:
  step_or_block_id*: string (non-empty) — ID of the step or block being cleaned up
  call*: object — Executor call executed for cleanup:
    object*: string (non-empty)
    method*: string (non-empty)
    args*: array of string
    keywords*: object; other keys: string | integer (0..)
    file: Host file (see section below) — A file this block puts on a test host, as in steps[].file (block kind STEP)
  description: string (non-empty)
  author_step_refs: array (minItems 1) of string (non-empty)
  precondition_locator: Quote locator (see section below) — Source locator when this cleanup undoes an added prerequisite step
  reason*: string (non-empty)
  rationale*: string (non-empty)
slot_bindings: array — Maps each expected-result slot in the recomposed record to the assertion IDs implementing it: every slot, each with at least one ID. Omit it together with execution_requirements, items:
  slot*: string (non-empty) — Expected-result slot ID (expected_results.slots[].slot_id in the recomposed record)
  assertions*: array (minItems 1) of string (non-empty) — Assertion IDs implementing this expected result: in blocks mode assertions[].id, in steps mode the id of an entry of expects or its place there from 1, written as a string
steps: array — Linear step list paired with expects; ignored when blocks is present, items:
  id: string (non-empty)
  object*: string (non-empty)
  method*: string (non-empty)
  args*: array of string
  keywords*: same as plan-ir.manual_cleanup_blocks[].call.keywords
  description: string (non-empty)
  author_step_refs: array (minItems 1, maxItems 32) of string (non-empty) — Ids of the author's action atoms this step carries out (atoms of kind action in items/<n>.json). A step may leave it out; every action atom has to be named by at least one step or block
  precondition_locator: Quote locator (see section below) — Source locator when this step adds a prerequisite (lowers to precondition_source; see plan-fields.md). For linear steps only: in blocks mode the source stands in block_context.preconditions
  file: Host file (see section below) — A file this step puts on a test host, with its text in content or in the file beside the plan that from names; leave args as []. The program writes the commands that carry it. A Python script goes into scripts where the brief says that the executor runs scripts
execution_requirements: array (minItems 1) — Binds the original expectations to criteria that the executor measures on the result of a managed call, where the brief lists such criteria with the call: after is the number of the step (in blocks mode of the block, which then has output), expectation the reference of the original expectation, criterion the id. Every original expectation has one entry, and the plan has no assertions, criteria or obligations of its own, items:
  after*: integer (1..)
  expectation*: string (non-empty)
  criterion*: string (non-empty)
expects: array — Linear expectation list paired with steps; ignored when blocks is present, items:
  id: string (non-empty)
  op: "not_found" | "equals" | "found_times" | "number_before" | "number_after" — Defaults to substring contains when omitted; not_found checks absence; equals checks exact whole-output equality; found_times checks how often the text occurs; number_before and number_after check the number beside the text
  count: integer (1..) — Goes with op found_times, which a count alone means too: the same as blocks[].assertions[].count
  min: integer (0..) — With op number_before or number_after, and max with it: the same as blocks[].assertions[].min
  max: integer (0..)
  after*: integer (1..) — 1-based position in steps, counting waits. The target must be the command that produced the output
  text: string (non-empty) — Text to match in device output, same rule as blocks[].assertions[].literal; defaults to the verbatim slice resolved from locator when omitted
  locator*: Quote locator (see section below)
  basis: "model_judgment"
  rationale: string (non-empty)
blocks: array — Block-mode plan; when present, lowering uses blocks. Look up required/optional fields per kind with contract-lookup.ts --block <kind> (that shows the lowered shape; in plan-ir@1 three things differ: locator stands in place of quote, ${addr:<key>} in place of an address, and there is no cleanup field, because the program writes the undo of device commands), items:
  id*: string (non-empty)
  kind*: "CONFIG" | "OBSERVE_ASSERT" | "OBSERVE_ONLY" | "CAPTURE" | "SELECT_CELL" | "CAPTURE_COMPARE" | "EXPECT_FROM" | "SLEEP" | "STEP" | "RESTORE_FROM"
  description: string (non-empty)
  author_step_refs: array (minItems 1, maxItems 32) of string (non-empty)
  call: object, same as plan-ir.manual_cleanup_blocks[].call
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
  locator: Quote locator (see section below) — Quote locator for this block (lowers to quote)
  expectation: string (non-empty)
  criterion: string (non-empty)
  table: object:
    format*: string (non-empty)
    separator*: string
    columns*: integer (1..)
    header*: boolean
  column: integer (1..)
  select: object; additional keys allowed
  assertions: array, items:
    id*: string (non-empty)
    output*: string (non-empty)
    op*: string (non-empty) — found, not_found, abs_found, found_times, number_before, number_after or equals. contract-lookup.ts --block OBSERVE_ASSERT says which of them the executor of this run carries out
    literal: string (non-empty) — Text to check in output, written as the output prints it. Every sign stands for itself and a run of blanks matches any run of blanks; for abs_found and equals the text is compared character for character, blanks too. The log of a finished case shows the pattern made from it: status:[ \t]+NOERROR for the text status: NOERROR. Defaults to the verbatim slice resolved from locator when omitted
    count: integer (1..) — With op found_times: the check passes when the text occurs exactly this many times in the whole output, counted without overlap. The output of a device command or a shell command begins with the echo of the command, and the text is counted there too; what a script printed has no echo
    min: integer (0..) — With op number_before or number_after, and max with it: the check passes when a number from min to max, both included, stands directly before or after the literal somewhere in the output, with blanks between them or none
    max: integer (0..)
    expectation*: string (non-empty)
    locator*: Quote locator (see section below) — Quote locator for this assertion: the expected result it serves (lowers to quote, its whole sentence). The literal need not stand in it
    criterion: string (non-empty) — Id of an entry in criteria[] of this plan. A criterion of the executor is bound in execution_requirements instead
block_context: object — Blocks mode only. Preconditions, causal links, and responders for blocks mode (same structure as block_context in plan-fields.md, using locator instead of quote):
  preconditions: array, items:
    object; additional keys allowed:
      locator: Quote locator (see section below)
  causal_links: array, items:
    object; additional keys allowed:
      locator: same as plan-ir.block_context.preconditions[].locator
  responders: array, items:
    object; additional keys allowed:
      locator: same as plan-ir.block_context.preconditions[].locator
criteria: array — Blocks mode only. Model-authored checkpoints for descriptive expected results with no literal declaration (same fields as criteria in plan-fields.md, using locator instead of quote; scope_root is filled automatically), items:
  id*: string (non-empty)
  expectation*: string (non-empty)
  locator*: same as plan-ir.expects[].locator
  kind*: "literal" | "count" | "capture_relation" — count for op found_times, and then literal and count both stand as in the assertion; capture_relation for a check against a captured value; literal for every other check
  operator*: "found" | "not_found" | "abs_found" | "found_times" | "number_before" | "number_after" | "equals"
  literal: string (non-empty)
  count: integer (1..)
  min: integer (0..)
  max: integer (0..)
  relation: string (non-empty)
  rationale*: string (non-empty)
obligations: array — Blocks mode only. One entry for each expected result of the author, with the ids of the assertions that show it, items:
  expectation*: string (non-empty)
  status*: "asserted"
  assertions*: array (minItems 1) of string (non-empty)
scripts: array (minItems 1, maxItems 16) — Python programs of this case for test hosts, run by steps that name them. Only where the brief has a line on Python scripts on test hosts: it gives the method, the hosts and the limits, items:
  name*: string (minLength 4) — File name: letters, digits, _ and -, ending in .py. Not the name of a module of Python itself, such as socket.py
  purpose*: string (non-empty, maxLength 200) — One Chinese sentence for the people who read the workbook: what this program does in this test
  program: string (non-empty) — Leave it out: the program is the file scripts[].name beside the plan file, as Python 3 reads it. A program written here is taken before that file. ${addr:<key>} works inside either. check-plan.ts compiles it first

## Quote locator
one of — Quote locator: the tool slices verbatim source text from it so you don't copy quote prose into IR. Two forms: a frozen reference with optional line_range and span, or an atom_id from the recomposed record with optional span
  · variant 1: object:
    reference*: string (non-empty) — Reference from this run's frozen sources: expected-node or atom references from items/<n>.json, or tree: references from briefs and cmd-lookup.ts
    line_range: array (minItems 2, maxItems 2) of integer (1..) — [start, end]: 1-based inclusive lines of the text of the reference itself; the line numbers beside src in the heading of an entry are those of the manual file and do not count here. Without line_range and span the quote is the whole text of the reference
    span: array (minItems 2, maxItems 2) of integer (0..) — [start, end]: 0-based start-inclusive, end-exclusive character slice within the selected text
  · variant 2: object:
    atom_id*: string (non-empty) — Atom ID of a test-case sentence (items/<n>.json atoms[].id, such as a2)
    span: same as quoteLocator (variant 1).span

## Host file
object — A file for a test host. A .py file is compiled by check-plan.ts here and again on the host, which then prints FILE_OK:
  path*: string (non-empty) — A name directly under /tmp, for example /tmp/<autoid>_client.py
  content: string (non-empty) — The full text, as it stands in the file: no shell quoting, no printf or echo. ${addr:<key>} works inside it
  from: string (non-empty) — In place of content: the name of a file beside the plan file that holds the text. Several steps may name the same one
