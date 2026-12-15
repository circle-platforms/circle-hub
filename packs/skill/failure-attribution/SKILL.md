---
name: failure-attribution
description: Read device output and the original case, extract a syntax rejection (^), the device's refusal in its own words, the character count of a long name and the number of the step that failed, and check the cause and the verbatim quotation an independent failure-analysis subagent submits.
---

# Failure analysis (evidence from device output and the case, checked against the `attribution` vocabulary and a verbatim quotation. A model conclusion is always a `hypothesis`. Inputs are read-only. New output is mode `0600`.)
- Extract a syntax rejection (`^`), an execution refusal, the character count of a long name (including `final_dot`) and the failed step: `node '<技能目录>/tools/attribute-failure.ts' extract --returns '<返回目录>' --item '<用例编号>' --markers '<失败标志JSON>' --out '<输出JSON>'` or `node '<技能目录>/tools/attribute-failure.ts' extract --session '<会话文件>' --log '<日志文件>' --out '<输出JSON>'`
- Check an attribution and a verbatim device quotation against a returns directory or one device text: `node '<技能目录>/tools/attribute-failure.ts' check --returns '<返回目录>' --item '<用例编号>' --notes '<说明JSON>'` or `node '<技能目录>/tools/attribute-failure.ts' check --device-text '<设备文本文件>' --item '<用例编号>' --notes '<说明JSON>'`
