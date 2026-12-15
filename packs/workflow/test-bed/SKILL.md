---
name: test-bed
description: Search, book, release or register an automated test environment, read environment facts, or ask how to write one command or read one read-only command on a device you have booked. Reads the test-environment inventory an administrator published. Not bound to a product line.
---

# Registering, booking and releasing an automated test environment

Read the workflow text and the automated-test-environment inventory an administrator published. The default `inputs.inventory` is `{"external":"doc:doc:bed-topology"}`.
The administrator publishes the inventory. A member's registration records only who it belongs to. It does not change the inventory. Relay every conclusion as it stands, and keep 「Hub 记录里…（未排除本地操作）」. That phrase is not a claim that local operations have been excluded, or that a gateway job has been stopped. This workflow is not bound to a product line: do not give `start_run` a `product`, `version` or `build`, and do not write them into `parameters`. `need.build` in a search condition is still a field of `need`.

- `search`: search by `need.devices` and `need.build`. With no `need`, still show who holds each device.
  Who holds it, since when (UTC, to the minute), and how many jobs have no terminal state, are written only for a member the environment is assigned to (the registrant, an administrator, or a person the executor assigned it to, or whose team it was assigned to). Another environment is written only as occupied. Do not write who holds it or when. No sentence contains a run id or a job id. The build that is installed is what was actually seen on the device: the conclusion gives the latest observation and its time (the observation holds only for that moment). A device that was never observed is written 「没有观察记录」. The installed build written in the inventory is no longer used.
- `facts`: compute listeners, blind addresses, backends and segments from the frozen inventory, give each device's latest observed build and time, and keep the disclosure of the current hold.
- `help`: on a device of one's own booking, ask "what should be written at this position of this line". Parameters: `booking` (the run id of the booking; the start's `predecessor` is the same id), `device` (the name, in the inventory, of a device the current account has booked), `line` (the command line to ask about, with no question mark). When the device has levels, also write `mode`.
  The Hub asks the whole line first. When the device has no explanation it drops the last word and asks again, until the device returns an explanation. It does not send Enter, it does not execute, and it changes nothing on the device. The answer lists every position that was asked, the device's own words there, the moment of the observation, the longest prefix for which the device returned an explanation, and the word after that prefix.
  The device's words are only what the device said about itself at that moment, with the two qualifiers 「目标自报」 and 「未排除本地操作」, and they hold only for the moment of the observation. They are not the command tree and not the manual. They are not a basis for an expected value. Whether a command exists is decided by the command tree. An example in an explanation is only an example. Do not copy it into an assertion.
  When the question did not get through (the executor declared no way to ask, this version of the target has not authenticated read-only, a job is running on the device, or the device did not answer), the answer states what is missing and the next step. That is not an error. Only a device the current account has booked can be asked. Someone else's cannot.
- `read`: on a device of one's own booking, read the output of one read-only command, to see how the device actually prints. Parameters: `booking` (the run id of the booking; `predecessor` is the same id), `device` (the name of a device the current account has booked), `line` (one read-only command, one line, and the whole line must match the command shape the administrator declared on the executor). No `mode`. The answer gives the device's output and the moment of the observation as they stand, with the two qualifiers 「目标自报」 and 「未排除本地操作」, and they hold only for that moment. They say only how the output is written and laid out. They are not a basis for an expected value. When the read did not get through, state what is missing and the next step. That is not an error.
- `register`: parameter `bed`. Before registering, confirm this really is the member's own environment, then register the automated test environment in the inventory under that member. When it already has a registrant, stop. Ask an administrator to check. Do not claim it by retrying.
- `acquire`: name `bed` and `need.devices`. When addresses are needed, add `addresses`: `{ "segment": <segment>, "count": <count> }`. Write `segment` as one of the `segments` that `facts` lists for this automated test environment, unchanged. A booking has no time limit. The lease is held by the run until release.
  Each booking is one lineage. Later script authoring, script merge and on-device dispatch take the booking run as predecessor and keep the same lease.
  After a booking succeeds the Hub runs one read-only version probe on the booked devices. 「预订时在设备上看到的构建」 in the answer gives each device's build and time. A device that could not be seen states the cause. The version probe before dispatch looks again.
- `release`: `booking` is the original booking run id. The start's `predecessor` is the same id. When to release is the member's decision, or the rule of the workflow that holds this booking.
  Before release, confirm every job under this booking already has a terminal state. A booking outside one's own lineage is checked again. Do not release someone else's booking.
  Copy this `start_run` (`predecessor` and `parameters.booking` are the same booking run id):
  ```json
  {
    "pack": "test-bed",
    "inputs": { "inventory": { "external": "doc:doc:bed-topology" } },
    "predecessor": "<原预订运行号>",
    "parameters": { "action": "release", "booking": "<同一预订运行号>" }
  }
  ```
  A device is reached only through the Hub's on-device run or a `test-bed` action. Do not use a terminal tool (terminal_connect, telnet, ssh) or a local script to connect to the device directly.
- `force_release`: parameters `bed` and a required `reason`, and optional `devices`. Ask the member before a forced release. Write the reason in the member's own words.
  With no `devices`, release every current hold key of that automated test environment, addresses included. With `devices`, release only the named devices.
  When a job has no terminal state, wait for it as the returned result says, or ask an administrator to check with `circle-hub job status` and dispose of it with `job dispose`.
  A local release does not stop a gateway job. Do not use it in place of checking the remote side. A later dispatch on the original lineage is refused.
- `unregister`: parameters `bed` and a required `reason`. The registrant or an administrator retires it, with a reason. When it is still held, force-release it first, or wait until it is released.

There is no renew operation. Do not pass `hours`, `need.hours` or `extend`.
An administrator corrects a false claim with `lease register <前缀> --owner <使用者> --reason <理由>`, or retires it with `lease unregister <前缀> --reason <理由>`.

Example of the idle wording: Hub 记录里空闲（未排除本地操作）。
