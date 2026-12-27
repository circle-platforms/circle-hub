# plan-ir@1 fields (authoring IR; generated from plan-ir.schema.json and tables/plan-ir-notes.json; * = required; "—" introduces the field description)

schema*: const "plan-ir@1" — Always this value
item*: string (non-empty) — The id of the case, as the task gives it
handling*: "handled" | "skipped" — handled: there is a plan. skipped: there is none, and reason says why
reason: string (non-empty) — With skipped: why the case has no plan, in Chinese, for the people who read the report
text: string (non-empty) — One Chinese sentence: what this plan does
unsettled: array of string (non-empty) — What you could not settle, one short Chinese sentence each, with the fact that is missing. The next writer of the case finds it here, and the people who get the delivery find it in delivery.json. No check reads it, and it is not sent
address_bindings: object — The addresses of the test environment that the plan uses, each under a key of letters, digits and _. ${addr:<key>} stands for the address in a command, a program or a text that is looked for; an address of the environment that is written out there is refused:
  <name>: object:
    role*: "dut_interface" | "backend_server" | "client_host" | "leased_ip" | "custom" — custom: the address stands in literal. The other roles let the program choose: dut_interface an interface address of a device under test; client_host one of a host that is neither a device under test nor the console; backend_server one of a server or, with service, the address of that registered service whatever host it is on; leased_ip an address that no machine has, of those that this run may use for virtual services and floating addresses, and another one for each key. device, subnet, same_subnet_as, exclude_seats and service narrow the choice; for leased_ip only subnet and same_subnet_as do. Of what is left an address on a segment of a device under test comes first. Once the form of the plan is right, the answer of check-plan.ts has the address that each key got
    family*: "ipv4" | "ipv6" — Address family
    device: string (non-empty) — Only this host of the inventory
    subnet: string (non-empty) — Only this subnet, such as 192.0.2.0/24
    same_subnet_as: string (non-empty) — The key of another binding: an address on the same subnet. Bindings linked this way are chosen together
    exclude_seats: array of string (non-empty) — Not these hosts of the inventory
    literal: string (non-empty) — With role custom: the address as it stands: one of the test environment, one that this run may use for virtual services and floating addresses, a network that one of them lies in, or one that the author wrote
    author_case_literal: string (non-empty) — The address the author wrote, where this one takes its place. The program records the change
    service: object — With role backend_server: a registered service. Refused where no address or more than one fits:
      proto*: "tcp" | "udp" — Transport protocol
      port*: integer (1..65535) — Port
      name: string (non-empty) — Its name in the inventory, where several share a protocol and port. A host is no name of a service: it stands in device
      application: string (non-empty) — Its application protocol in the inventory, such as ftp, where several share a protocol and port
cleanup_mode: "auto" | "none" | "manual" — Who writes the undo of the device commands. auto, also when it is left out: the program, at the end of the plan and in reverse order; what the executor clears by itself needs none, and for a command that the product gives no undo for it writes none: the plan gives that in manual_cleanup_blocks. The undo of on is off, and of off is on, where the tree has it with the arguments of the line, whatever the device had before; a plan whose last one takes back the one before gets none. manual: the same, and manual_cleanup_blocks gives the undo of a command for which check-plan.ts asks. none: the plan changes nothing that needs an undo
manual_cleanup_blocks: array — With cleanup_mode manual: the undo of a command whose undo has more than one form in the command tree, and of one for which the product gives none and that the executor does not clear, unless it takes back what the plan has set before. check-plan.ts names both, items:
  step_or_block_id*: string (non-empty) — The id of the step or block that is undone; a step without an id is step_<its number>. Entries with one id are sent one right behind the other, such as an undo that asks on the device and its answer
  input_register: string (non-empty) — In a plan of blocks, the register holding the selected value used by the undo command
  call*: object — The call that undoes it:
    object*: string (non-empty)
    method*: string (non-empty)
    args*: array of string
    keywords*: object; other keys: string | integer (0..)
    file: Host file (see section below) — A text this block puts on a test host, as in steps[].file (kind STEP)
  description: string (non-empty)
  author_step_refs: array (minItems 1) of string (non-empty)
  precondition_locator: Quote locator (see section below) — As in steps[]
  reason: string (non-empty)
  rationale: string (non-empty)
slot_bindings: array — Leave it out: the program binds the slots of the recomposed record to the checks of the expected result they stand for, items:
  slot*: string (non-empty) — Id of a slot in the recomposed record
  assertions*: array (minItems 1) of string (non-empty) — Ids of the assertions; in a plan with steps the number of an entry of expects, written as a string
steps: array — The calls of the plan in their order. A plan has steps with expects, or blocks, items:
  id: string (non-empty)
  object*: string (non-empty)
  method*: string (non-empty)
  args*: array of string
  keywords*: same as plan-ir.manual_cleanup_blocks[].call.keywords
  description: string (non-empty) — One short Chinese sentence for the people who read the workbook: what this step does
  author_step_refs: array (minItems 1, maxItems 32) of string (non-empty) — The author's actions that this step carries out, by their ids, such as ["a1"]. Each action is named by at least one step
  precondition_locator: Quote locator (see section below) — For a step that neither the author nor the recomposition asks for: the place in the manual or in a specification that does
  file: Host file (see section below) — Puts a text on a test host, with args []: only where the executor runs no scripts, or for a file that is no program
execution_requirements: array (minItems 1) — Only where the task lists criteria that the executor measures on a managed call: {after: the number of the step, or of the block, which then has output; expectation: the reference of the expected result; criterion: its id}, one entry for every expected result. Such a plan has expects [] and no assertions, items:
  after*: integer (1..)
  expectation*: string (non-empty)
  criterion*: string (non-empty)
expects: array — The checks of a plan with steps. A check that finds nothing fails the case, and a step without a check decides nothing, items:
  id: string (non-empty)
  op: "not_found" | "equals" | "found_times" | "number_before" | "number_after" — Left out: the text is found. not_found: the text is absent; here it is a piece of the expected result, or a complete parameter that this plan configured and removed before the query on the object that is read, or found on that object between the two, and in blocks it can be any text. equals: the whole output is the text. found_times, or count alone: the text stands in the output exactly count times. number_before, number_after: a number from min to max stands directly before or after the text
  count: integer (1..) — With found_times: how often the text stands in the whole output, as in blocks[].assertions[].count
  min: integer (0..) — With number_before or number_after, and max with it. Both belong to the range, and blanks may stand between the number and the text
  max: integer (0..)
  after*: integer (1..) — The number of the step whose output is read, from 1, waits counted. The check reads the whole output of that step
  text: string (non-empty) — The text, as the output prints it: every sign stands for itself, and a run of blanks matches any run of blanks, so that one text can run over several columns of a row. A check that the command of the step itself passes is refused, since the output begins with the echo of the command. Left out: the words of the expected result
  locator: Quote locator (see section below) — The expected result that the check serves, {"atom_id": "a2"}. Left out where the case has only one expected result
  basis: "model_judgment" — Leave it out: the program writes it where the text does not stand in the expected result
  rationale: string (non-empty) — One Chinese sentence: why this text shows the expected result. Left out: the description of the step
blocks: array — The other form of a plan, for one that looks for the absence of a text of its own, puts a cell of a printed table into a later command, or needs a check that this run has for blocks alone. contract-lookup.ts --block '<kind>' gives what a kind does, its fields and an example, items:
  id*: string (non-empty)
  kind*: "CONFIG" | "OBSERVE_ASSERT" | "OBSERVE_ONLY" | "CAPTURE" | "SELECT_CELL" | "CAPTURE_COMPARE" | "EXPECT_FROM" | "SLEEP" | "STEP" | "RESTORE_FROM"
  description: string (non-empty) — One short Chinese sentence for the people who read the workbook: what this block does
  author_step_refs: array (minItems 1, maxItems 32) of string (non-empty) — The author's actions that this block carries out, by their ids, such as ["a1"]. Each action is named by at least one block
  call: object, same as plan-ir.manual_cleanup_blocks[].call
  output: string (non-empty) — In a STEP or an EXPECT_FROM: the id of the block itself. A STEP that has it is an observation. In a CAPTURE_COMPARE: the id of the CAPTURE that made the second text
  register: string (non-empty) — The name under which the output, or the cell, is kept
  input_register: string (non-empty) — The register of a cell. {} in the first argument of the call stands for the cell
  from: string (non-empty) — The register of the CAPTURE whose output is cut
  for: string (non-empty) — The id of the block whose configuration is restored
  expected_from: string (non-empty) — The register that holds the expected text
  left: string (non-empty) — A register
  right: string (non-empty) — Another register
  relation: string (non-empty) — same or differs
  op: string (non-empty)
  locator: Quote locator (see section below) — The expected result this block serves, for EXPECT_FROM and CAPTURE_COMPARE
  expectation: string (non-empty)
  criterion: string (non-empty)
  table: object — Each line of the kept output is cut at every place where separator stands, as plain text; with format blanks, which not every executor has, at every run of blanks inside it, and separator is empty: a cell without text gives no part there, and the parts behind it move up. A line that gives another number of parts than columns is no row:
    format*: string (non-empty) — delimited: columns parts. key_value: two parts, cut at the first separator
    separator*: string — A text that does not begin or end with a blank and is not all digits
    columns*: integer (1..) — The number of parts
    header*: boolean — true leaves out the first row
  column: integer (1..) — The part that is taken, from 1. It has 1 to 255 characters out of A-Z a-z 0-9 . _ + : - and no blank
  select: object; additional keys allowed — The row: {"row": n}, counted from 1 over the rows that are left, or {"where": [{"column": n, "value": "<the whole part>"}]}. Exactly one row remains, or the case fails
  assertions: array — The checks of the output of this block, items:
    id: string (non-empty) — Left out: made by the program
    output: string (non-empty) — Leave it out: this block
    op: string (non-empty) — found (also when it is left out), not_found, abs_found, found_times, number_before, number_after or equals. contract-lookup.ts --block OBSERVE_ASSERT says which of them the executor of this run carries out. The text of a not_found can be any; alone it holds for an empty output too
    literal: string (non-empty) — The text, as the output prints it. Every sign stands for itself and a run of blanks matches any run of blanks, so that one text can run over several columns of a row; for abs_found and equals blanks too are compared one by one. The log of a finished case shows the pattern made from it: state:[ \t]+up for the text state: up. Left out: the words of the expected result
    count: integer (1..) — With found_times: how often the text stands in the whole output, counted without overlap. The echo of a device or shell command at the beginning of the output counts too; what a script printed has no echo
    min: integer (0..) — With number_before or number_after, and max with it: a number from min to max, both included, stands directly before or after the literal somewhere in the output, with blanks between them or none
    max: integer (0..)
    expectation: string (non-empty) — Leave it out: the program takes it from locator
    locator: same as plan-ir.expects[].locator
    criterion: string (non-empty) — Leave it out: the program writes the entry of criteria
    rationale: string (non-empty) — One Chinese sentence: why this text shows the expected result. Left out: the description of the block
block_context: object — With blocks: how the blocks belong together:
  preconditions: array — [] where there is none. Otherwise {id, state: present, absent or unmet, for: the id of the block it holds for, established_by: ids of earlier blocks that show it, locator}; with unmet also missing and next_action, items:
    object; additional keys allowed:
      locator: Quote locator (see section below)
  causal_links: array — One row for each block that configures the device: {from: its id, to: the id of an observation block at or after it (OBSERVE_ONLY counts), locator: the words of the manual or of a specification that say the setting shows there}, items:
    object; additional keys allowed:
      locator: same as plan-ir.block_context.preconditions[].locator
  responders: array — One row for each block that runs a shell command on a test host and returns its output (OBSERVE_ASSERT, OBSERVE_ONLY, CAPTURE, STEP with output): {output: the id of that block, kind, ref, locator}. kind fixture: an earlier step of this plan answers, or wrote the file that is read, and ref is its id; device: ref is the name of the device; bed_service: ref is the host of the registered service; undetermined: with missing and next_action. An observation on a device and a script run by the executor need none, items:
    object; additional keys allowed:
      locator: same as plan-ir.block_context.preconditions[].locator
criteria: array — Leave it out: the program writes one entry for each check, but for one against a kept text (EXPECT_FROM, CAPTURE_COMPARE), whose block names its entry in criterion, items:
  id*: string (non-empty)
  expectation*: string (non-empty)
  locator*: Quote locator (see section below)
  kind*: "literal" | "count" | "capture_relation" — count for found_times; capture_relation for a check against a kept value; literal for every other
  operator*: "found" | "not_found" | "abs_found" | "found_times" | "number_before" | "number_after" | "equals"
  literal: string (non-empty)
  count: integer (1..)
  min: integer (0..)
  max: integer (0..)
  relation: string (non-empty)
  rationale*: string (non-empty)
obligations: array — Leave it out: the program writes one entry for each expected result, items:
  expectation*: string (non-empty)
  status*: "asserted"
  assertions*: array (minItems 1) of string (non-empty)
scripts: array (minItems 1, maxItems 16) — The Python programs of this case for test hosts, each a file beside the plan file. A step runs one by its name, where the task has a call for that, items:
  name*: string (minLength 4) — File name: letters, digits, _ and -, ending in .py. Not the name of a module of Python itself, such as socket.py
  purpose*: string (non-empty, maxLength 200) — One Chinese sentence for the people who read the workbook: what this program does in this test
  program: string (non-empty) — Leave it out: the program is the file of that name beside the plan file. ${addr:<key>} works inside it. check-plan.ts compiles it

## Quote locator
one of — Names a source; the program takes the words from it
  · variant 1: object:
    reference*: string (non-empty) — A reference of the task file or of a look-up (tree:... or src:...). Each hash in it may be cut to its first 12 characters
    line_range: array (minItems 2, maxItems 2) of integer (1..) — [first, last]: lines of the text of the reference itself, from 1; of a specification, those of its file. Without line_range and span the whole text is quoted
    span: array (minItems 2, maxItems 2) of integer (0..) — [start, end]: characters of the text, from 0, end not included
  · variant 2: object:
    atom_id*: string (non-empty) — The id of a sentence of the author, such as a2
    span: same as quoteLocator (variant 1).span

## Host file
object — A text for a test host. A .py file is compiled by check-plan.ts and again on the host, which then prints FILE_OK:
  path*: string (non-empty) — A name directly under /tmp
  content: string (non-empty) — The text as it stands in the file. ${addr:<key>} works inside it
  from: string (non-empty) — In place of content: the name of a file beside the plan file that holds the text
