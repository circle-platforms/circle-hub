# Restarting a compile

Restarting in the same work directory with another booking handles both per their `booking_acquired` flags without double release; already-delivered execution results aren't re-run and the reply names the reused delivery. Optional args: `autoid`/`scope`/`exclude`, `spec`, `keep_booking:true`, `release_booking:true`, `model`, `retry_models`/`agent_timeout_seconds`, and `needs_decision` fill-ins (`booking`/`product`/`build`/`version`/`contract`/`inventory`/`profile`). Manual release (only if user asks): `{"pack":"test-bed","inputs":{"inventory":{"external":"doc:doc:bed-topology"}},"predecessor":"<booking>","parameters":{"action":"release","booking":"<same booking>"}}`. Runs in background; don't poll—read `Result` on completion.

A new launch in the same work directory checks Hub for input updates. A restart requested by the job through its single-use `next.args.redispatch` keeps its sealed inputs; only a changed active workflow pack renews it.
- Only `case-compile` pack updated: keep files, open a new authoring run on the new version, carry plans verbatim for Hub re-verification, restore paused/excluded cases, and re-run test execution for every case in the active compile scope. Delivered scopes remain available for the final assembly.
- Any other input updated (mind map, spec, manual/command tree, product pack) or `subject`/`build` differs: move prior files to `previous-compile-<n>` (including the scope index, all later scope files and the final scope delivery; earlier deliveries remain available) and recompile from scratch.
- Nothing changed: resume in place. When `build` is omitted, Hub observes the booked devices' build, so changing the build triggers a fresh compile.

Load the skill in the current session. Its hooks require Node 22.18 or newer on PATH.
