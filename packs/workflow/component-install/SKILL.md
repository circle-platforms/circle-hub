---
name: component-install
description: Update the runner component or the Python libraries of a booked test environment to the kit an administrator put in use at the Hub. The case compiler starts it by itself before a compile. Triggers on Chinese phrases like “更新执行器组件” or “给测试环境装 Python 库”.
---

# Updating the components of a test environment

The Hub keeps one kit in use for each runner component and for each set of Python libraries. A run of this workflow installs one of them on one booked test environment. The case compiler compares the environment with the kits in use and starts the run itself.

- `GET /run-export/<booking>/components` lists what differs. Each entry with `start` has the `inputs` and `parameters` of `start_run`; `pack` is this pack and `predecessor` is the booking run id. `held` or `refused` stands where nothing may be started, with the reason.
- `inputs.request` is `{"external":"kit:component:<name>"}` or `{"external":"kit:libraries:<name>"}`, without a version. The Hub makes the request from the kit in use. A file or another version is refused.
- The run has one item and no slots. `submit_result` with `{"item":"<the item id>","handling":"handled","slots":{}}` lets the Hub send the request. The same submission, word for word, reads the progress. A run that was not sent within one hour of its start is not sent any more.
- The first line of the item's log is one JSON object: `component` with `state`, `step`, `reason` and `release`, or `libraries` with `state` and one entry for each test host. The gateway restarts while a component is switched.
- When a component was installed, the Hub registers the new executor rules before the job counts as ended.
