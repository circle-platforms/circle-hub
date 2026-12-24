---
name: failure-attribution
description: Extract deterministic syntax rejections (^), execution refusals, long-name lengths, and abort steps from device outputs, and validate failure attribution labels and verbatim quotes. 分析测试执行失败原因、抽取设备拒绝证据、检查失败分析结论与设备引文时使用。
---

# Test-Execution Failure Attribution

Deterministic local tools that read device outputs and test cases, check `attribution` vocabulary codes and verbatim device quotes, and write new `0600` files without overwriting existing outputs. Model diagnoses stay marked as `hypothesis` until verified by a fresh test execution.

## Terms
- **Syntax rejection** (`^`): CLI command rejected by the device before execution.
- **Execution refusal**: Device reply matching declared failure markers.
- **Long-name measurement** (`final_dot`): Character counts for 64+ char names; `final_dot: true` indicates an excluded trailing dot.

## Commands
- To extract syntax rejections, execution refusals, long-name counts, and abort step numbers:
  - From a returns directory:
    `node '<skill_dir>/tools/attribute-failure.ts' extract --returns '<returns_dir>' --item '<case_id>' --markers '<markers_json>' --out '<out_json>'`
  - From raw session/log files:
    `node '<skill_dir>/tools/attribute-failure.ts' extract --session '<session_file>' --log '<log_file>' --out '<out_json>'`
- To validate attribution notes and verbatim device quotes:
  - Against a returns directory:
    `node '<skill_dir>/tools/attribute-failure.ts' check --returns '<returns_dir>' --item '<case_id>' --notes '<notes_json>'`
  - Against a single device output file:
    `node '<skill_dir>/tools/attribute-failure.ts' check --device-text '<device_text_file>' --item '<case_id>' --notes '<notes_json>'`
