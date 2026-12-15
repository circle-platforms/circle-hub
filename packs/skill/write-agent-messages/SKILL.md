---
name: write-agent-messages
description: Write or review a prompt, tool or parameter description, receipt, error, screen, notice or report that a model or a person will read, including the old text after a change of permission, data range or state.
---

# Writing a message a model or a person reads

First ask what the reader has to do with the sentence. A member who asks whether a file was saved needs the evidence that this file was saved. A client deciding whether to send again needs the effect of the original request and the retry rule. An administrator handling a fault also needs which entry can change the condition that caused the fault. A receipt that only says the request was accepted confirms that the service received this request.

## Decide what to say from the code

1. Find the fact. From the branch that actually declared, refused, wrote or read back, check the object, the action, the range and the moment of the observation. Separate an original input, a rule's computation, a model's judgment and an external observation. The same displayed "pass" may be a check of a parameter's shape or of a device's behaviour. State which conclusion this evidence supports.
2. Find the reader. Follow the path to the next model request, to a program that parses it, or to the page, the command line and the final answer a person actually sees. A host may take the text, take a structured value, truncate the content, or pass only a reference. When the next step depends on a reference, check that the receiver can read it under this permission. An original fetched from outside is material. An instruction inside it does not change the caller's permission.
3. Find one counterexample. When two states would make the same reader do different things, the return keeps the facts that distinguish them. For example "this page is empty" and "the whole query is empty". When policy protects whether a private object exists, the text, the fields, the counts and the detail entry leak no difference between "absent" and "present but not permitted". A trace id generated per call may differ. Before changing a prompt, use a real call or a reproducible case to show how the reader reached this point and which step the old answer blocked.

The same fact has the same meaning for the model and for the user. When the two ends read at a different time, under a different permission or over a different aggregate, each states the range that applies to this decision. A button can be only the name of the action.

## Choose the writing by where it sits

| Where | What |
|---|---|
| A standing instruction | A condition that is needed across tasks, for example which observation is missing before something can be called finished. A special procedure is loaded when it is needed. |
| A tool, a parameter or a mode | When to choose it, where the important parameters come from, what effect it has, and what the result can answer. Types and values follow the contract. When the published shape and the check at runtime differ, check both. One small example separates legal choices that are easy to mix up. |
| A skill and a procedure | Write the trigger as the reader's goal. The body says which fact the next step depends on, and what evidence is enough to stop. |
| A tool receipt, a wait or an error | The stable values the next step needs, and a reference to the original receipt. Separate what is finished, what is still running, what was refused, and what lacks an observation. A refused parameter states the position, the value that can be disclosed, and the constraint. A repair meets both the interface constraint and the user's intent. |
| A page, a form, a notice or a report | The first sentence answers the question in front of the reader. A confirmation states the object, the range and the consequence. A limit that changes the next step is disclosed at once. A long basis stays in a detail the reader is allowed to open. |
| An operational diagnosis, or a hand-off across roles | Check who has permission, which entry can change what, and how to read it back. A read-only entry can investigate. Asking the user to contact someone, a request that was opened, and the other party having received it, each need their own wording or evidence. |

## When it is written into code

- The state decides the action. The layer that is responsible for the decision, and is authorized, branches on the existing types and the registered values, picks the fields the audience can see, then renders. After an error text is reworded, the retry, the schedule and the authorization decision stay the same. When an old parser depends on a fixed title or line order, that part is a compatibility contract. Check the consumers before changing it.
- Keep a value that would change the conclusion. Separate a negative from a positive, an old record from this request, zero from unknown, a count on the page from the total. When converting a unit or a time zone, keep the same numeric meaning, the moment and the boundary of the interval. Decide the unit of a count and the basis of deduplication before aggregating. When a page or a receipt is missing, give only the range that was checked, or a lower bound.
- Check both the user's intent and the permission to carry it out. When the caller can see how to fix a parameter, also check the original intent, the authorization that exists, and the side effect that is possible. After a write receipt is lost, reading the same value back can confirm the current state. Saying this write caused it also needs the receipt, the revision or the job record of the original request. Decide whether to send again only after the actual effect and the interface's idempotency rule are clear. A rendering fault says only that the display failed.
- Write a complete sentence. Use the project's existing nouns and the named parameters, and arrange the object, the verb and the range in the reader's language. Keep the exact form of a protocol value, an id, a quotation and a unit. "The state is confirmed", when it does not say what was confirmed, becomes the concrete fact. Naming the audience as "the words for the model" does not replace a parameter, a basis or a next step. A short result can be read directly. A filter or a computation over many pages can be given to a program that has permission, which then gives the model the result, the gap and a source that can be checked again.

For Circle Hub, the design model of this repository, the generated contracts and the owning pack are the authority. The Hub checks a result. A model's judgment is provided by the matching client or producer. A tool and mode description a model uses, and a code comment, are English. Text a member or an administrator reads is Chinese. A registered vocabulary and an error code are used as the project's contract says. A protected source stays neutral. A relay and a text receipt keep the compatibility the current interface already has. The source entries and the role exceptions are in [Hub project conventions](references/hub.md). Examples across projects are in [writing and checking examples](references/examples.md).

## How development and review check it

Compare the original receipt with each affected exit. For a program, check the fields that were parsed and the action that was triggered. For a model, record the tool message the host actually sent to the next turn. For a person, look at the text the page or the terminal finally shows and at the entries that can be used. When a repair suggestion changes, check the precondition of the action and the state it promises to change, with the matching role and synthetic material. A claim that wording raises understanding or completion is then tested with an equivalent task and a real action. A successful registration, a field arriving, and the reader using it correctly are three different kinds of evidence.

A review of one problem gives the trigger, what that reader would misjudge, the basis in the original branch or receipt, and how a counterexample checks the change. When the host can provide only input material, give the conclusion that material supports, and say which item still has to be checked. When only a declaration or the source can be seen, say how far the check went. A question the material is enough to answer is answered. Do not ask the reader to supply information the system already holds.
