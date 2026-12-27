---
name: test-bed
description: Search, inspect facts, acquire, release, force-release, register, or unregister test beds from the administrator-published inventory, or query CLI help and read-only command output on a booked device. Triggers on Chinese phrases like “搜索测试环境”, “预订测试环境”, “释放测试环境”, “查看测试环境事实”, or “读设备只读输出”.
---

# Test bed registration, booking, and release (`test-bed`)

## Terms
- **Test bed (`测试环境`)**: a named group of devices and network segments in the administrator-published inventory (`inputs.inventory`, default `{"external":"doc:doc:bed-topology"}`).
- **Booking lineage (`预订谱系`)**: the run lineage rooted at an `acquire` run that holds the lease until `release` or `force_release`.
- **Qualifiers**: caveats of the answers that a reply to the user keeps, in these Chinese words: "The Hub records show it as ..." is `Hub 记录里…`, "local operations are not excluded" is `未排除本地操作`, "There is no observation" is `没有观察记录`, "reported by the target itself" is `目标自报`.

## Operating rules
- Read the workflow specification and the administrator-published test-bed inventory first (default `inputs.inventory`: `{"external":"doc:doc:bed-topology"}`).
- Registration records ownership only and does not modify the inventory.
- Relay every Hub conclusion in full, keeping `Hub 记录里…（未排除本地操作）`. Don't claim local operations were excluded or gateway jobs stopped, because Hub lease records cannot observe direct local device access.
- This workflow is unbound to any product line: don't pass `product`, `version`, or `build` on `start_run` or inside `parameters`. `need.build` stays a field of `parameters.need`.
- Interact with devices only through Hub test execution or `test-bed` actions. Don't use terminal tools (`terminal_connect`, `telnet`, `ssh`) or local scripts to connect directly to devices, because direct access bypasses Hub lease isolation and observation records.
- There is no renewal action: don't pass `hours`, `need.hours`, or `extend`.

## Actions
- `search`: filter by `need.devices` and `need.build`, or omit `need` to display every device's occupancy. Holder name, start time (UTC to the minute), and non-terminal job counts are shown only to users assigned this test bed (the registered owner, an administrator, or a user whose account or team is assigned the executor); other beds show only occupied status without holder or start time. Prose never includes run IDs or job IDs. Installed builds reflect the latest device observation with timestamp (valid only at that instant), or the answer says that there is no observation; manifest-declared builds are no longer used.
- `facts`: compute listener candidates, blind addresses, backends, and free address counts per segment from the frozen inventory, alongside each device's latest observed build and timestamp and current occupancy disclosures.
- `help`: ask a booked device what syntax is expected at a position on a command line. Parameters: `booking` (original booking run ID; set `start_run.predecessor` to the same ID), `device` (name of the device booked by the current account), `line` (command line without `?`), and optional `mode` when the device uses modes. Hub queries the full line and trims trailing tokens until the device returns help text, without pressing Enter, executing, or altering device state. The reply lists each queried position, verbatim device output with observation time, and the longest prefix that returned help plus its following token. Device replies carry both qualifiers, "reported by the target itself" and "local operations not excluded", valid only at that instant: they are neither a command tree nor a manual, cannot serve as expected-result evidence (the command tree is authoritative for command existence), and examples in help text shouldn't be copied into assertions. If probing cannot run (undeclared probe, uncertified target version, active job on device, or no response), the reply states what is missing and the next step rather than failing as an error. Available only for devices booked by the current account.
- `read`: execute one read-only command on a booked device to observe actual output formatting. Parameters: `booking` (original booking run ID, same as `predecessor`), `device` (device booked by the current account), and `line` (one single-line read-only command matching the command shape declared by the administrator in the executor), with no `mode`. Output carries the qualifiers "reported by the target itself" and "local operations not excluded", valid only at that instant: it documents layout and formatting only and cannot serve as expected-result evidence. When reading cannot run, the reply states what is missing and the next step rather than an error.
- `register`: parameter `bed`. Confirm with the user that the test bed belongs to them before registering it under their account. If already registered, stop and ask an administrator to check instead of retrying to claim it.
- `acquire`: specify `bed` and `need.devices`; to allocate free addresses, include `addresses: { "segment": <segment>, "count": <count> }` using an exact segment listed by `facts`. Bookings have no duration limit and remain held by the run lineage until released. Downstream script authoring, merging, and test-execution dispatches pass the booking run as `predecessor` to reuse the same lease. After booking succeeds, Hub runs a read-only version probe on each booked device and reports the observed build and time (or why probing did not complete); pre-dispatch probing checks again.
- `release`: set `booking` and `start_run.predecessor` to the original booking run ID. When to release is decided by the user or by the workflow holding the booking; verify all jobs under the booking have reached terminal state before releasing. If the booking is not in your lineage, check again and don't release someone else's booking.
  Copy-paste `start_run` request (`predecessor` and `parameters.booking` use the same booking run ID):
  ```json
  {
    "pack": "test-bed",
    "inputs": { "inventory": { "external": "doc:doc:bed-topology" } },
    "predecessor": "<booking_run_id>",
    "parameters": { "action": "release", "booking": "<booking_run_id>" }
  }
  ```
- `force_release`: parameters `bed`, required `reason`, and optional `devices`. Confirm with the user before force-releasing and pass `reason` verbatim. Omitting `devices` releases every active key on the test bed (including allocated addresses); passing `devices` releases only those devices. If non-terminal jobs remain, wait per the returned status or ask an administrator to check with `circle-hub job status` and handle with `job dispose`; local release cannot stop gateway jobs and does not substitute for remote checks. Later dispatches on the old lineage are refused.
- `unregister`: parameters `bed` and required `reason`. Executed by the registered owner or an administrator with a reason; if leases remain active, force-release them or wait for release first.

## Administrator commands and verbatim idle example
Administrators correct misclaimed ownership with `lease register <prefix> --owner <user> --reason <reason>` or unregister with `lease unregister <prefix> --reason <reason>`.

A free environment, as a reply to the user says it: Hub 记录里空闲（未排除本地操作）。
