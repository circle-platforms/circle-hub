---
name: source-read
description: Read original artifacts from business systems through allow-listed read-only routes in any workflow to obtain content-addressed source references and projections with zero requirements. Triggers on Chinese phrases like “读取平台原件”, “查缺陷或需求详情”, “读脑图文档”, “查构建页”, or “查规格目录清单”.
---

# Read one allow-listed original (source-read)

From any workflow, read one allow-listed original: a defect, a requirement, a build, a mind map, a build page, a specification listing, a manual file, or an SVN file.

No product line. No requirements. On start_run the Hub reads through the system-pack connector, returns `src:<sha256>`, and starts the feed projection. The projection may continue in the background. Completion, the version binding and contradictions are whatever a later feed receipt says.

## When

Call start_run on source-read when the work needs the original and its parsed structure.

The Hub guarantees a read-only call, an immutable content-addressed original, credentials that stay in the vault, and an unknown that stays unknown.

## Slots

Every slot is optional. One run may set several.

| Slot | What | External | Example |
| --- | --- | --- | --- |
| `defect` | one PLM defect | `plm:bug` | `{"external":"plm:bug:57001"}` |
| `defect_list` | PLM defects by name=value joined with &. Names: product, status, severity, assignedTo, openedBy, lastEditedDate_start, lastEditedDate_end. Not paged. The answer states the condition and the row count. An empty list does not mean there are none. | `plm:bug-list` | `{"external":"plm:bug-list:assignedTo=alice&status=active"}` |
| `story` | one PLM requirement | `plm:story` | `{"external":"plm:story:20931"}` |
| `build` | PLM builds of a product | `plm:builds` | `{"external":"plm:builds:101"}` |
| `mindmap` | an agile mind map or a directory search | `agile:mindmap` / `agile:search` | `{"external":"agile:mindmap:880001"}` |
| `build_page` | a build-site page or file | `buildsite:listing` / `buildsite:file` | `{"external":"buildsite:listing:rel_demo.html"}` |
| `spec_list` | direct members of the configured specification folders. A listing only. | `manual:spec-list` | `{"external":"manual:spec-list:configured"}` |
| `manual_file` | a manual or document file | `manual:file` / `openkm:file` | `{"external":"manual:file:cli.md"}` |
| `svn_file` | a read-only SVN file | `svn:file` | `{"external":"svn:file:17/path/to/file.txt"}` |
| `external` | one read-only item of an authorized custom system | `*:*` as list_task_packs declares | `{"external":"<system>:<type>:<id>"}` |

## Find a specification: list, then read

An empty attachment list, or a knowledge search with no hit, does not mean the document store has no original. Confirm the workflows and inputs this account may use from list_task_packs. A declared type is not an enabled resource. Call only a source that is enabled and granted. When the resource state is unknown, say it is not yet checked and ask the resource administrator. Do not recommend `openkm:file` or invent a path. A manual mirror does not prove OpenKM.

1. Read `spec_list: {"external":"manual:spec-list:configured"}`. It lists the direct members of the administrator's `spec_folders`. No keyword score, no model choice, no recursion, no file body. No folder setting is not “there is no specification”. Ask the administrator to configure it, then read again.
2. Read the projection of this run's exact `src:` and check `folders`, `files`, `directories`, `unread`, `complete`. A complete empty list only says those directories had no direct file in this observation. Unexpanded subdirectories, unread directories and other sources stay unknown. `complete: false` is not an empty list and not the whole store.
3. The client proposes a candidate from the list and reads `manual_file: {"external":"manual:file:<path>"}` with that exact `path`. A file name or a title does not prove it belongs to a requirement. After the body is read, match the requirement id, the title and a verbatim passage. The model states the judgment and its ground. The Hub does not match by meaning.
4. The reply names the directories and candidates actually read, the time and the reference, the sources that could not be checked, and a next step that can be done. An unread source is “尚未检查”, not “不存在”. A withheld or unavailable original is not absence either.

## Call

start_run with `pack: "source-read"` and the inputs. Several sources may be read in one run. See the slot examples above.

On success the structured result has:

- `run.sources`: `reference` (`src:<sha256>` or a fragment), `external`, `role` (`subject`), `media_type`, `label`, `coverage`.
- `run.target_basis`: the version ground.
- `result`: the receipt of a run with no requirements. It is not a finished projection and not proof that contradictions are zero.
- `feeding_objects` / `feeding_pending`: registered references, and facts still missing with a next step. While the answer says the projection is in progress, do not call an empty list zero cases, unbound, or finished. Later, read the status with the existing run id and the result `rec:`. Do not read again. Identical missing-text for one source is deduplicated. Do not add the numbers in that text into a total. Count readable rows when a total is needed. An unlocked command tree means command identity was not checked. It does not mean the author omitted a command.

get_nodes reads `reference`. Follow `cursor` when the original is long.

## When a read does not return the body

1. **No such id.** The run still succeeds. The absence (which system, read at what time) is bound as that input's source. The `SOURCE_ABSENT` gap names the next step. The same id may be another type on that system. When the gap lists other single-object types this workflow can read, read those with the same id first (a missing defect, then the requirement of that id). Answer from what was read, and say it is not the type the member named. Only after each of those reads is empty, say it is not there. Do not leave that step to the member.
2. **Route or type.** An external form the slot does not accept is `SUBMISSION_SCHEMA_VIOLATION`, with the types it does accept.
3. **Unreachable.** A network break, a timeout, or a system that is down for the moment is `SOURCE_RETRYABLE`, with the next time a retry is allowed.
4. **Not permitted.** The object exists and this account may not read it: `SOURCE_NOT_PERMITTED`, naming who can share or assign it. A Hub login failure, an expired Hub login, a source that rejected the Hub account, or a withheld body that does not show whether the object exists, is only the neutral `SOURCE_UNAVAILABLE`. The cause stays in the administrator record. Do not infer a missing permission from it.
5. **Pending review.** A single object whose body holds an unchecked suspected credential is not returned, and the hit is not described. A withheld manual, file, build page or list does not show that the object exists; use the previous case. A read-only workflow binds the observation, the run still ends, the gap is `SOURCE_PENDING_REVIEW`, and coverage is partial. Tell the member the object exists and the content is waiting for review. The next step is to read the original on the source system. After an administrator reviews it, read again. Do not read it another way.
6. **No input.** `source-read.no_source`: provide at least one source.
