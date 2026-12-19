# `failure-attribution`：失败分析通用 skill
独立抽取设备输出中的 `^` 语法拒绝、执行拒绝、64+ 字符长名证据与异常步骤，并按 `attribution` 词表检查失败结论与逐字引文（模块 `attribution`，子代理 [`agents/failure-attributor.md`](agents/failure-attributor.md)，契约 JSON Schema 2020-12：[`failure-analysis.input`](tables/failure-analysis.input.schema.json)、[`failure-analysis.output`](tables/failure-analysis.output.schema.json)，五类规范报错）；示例：`node packs/skill/failure-attribution/tools/attribute-failure.ts extract --session session.txt --markers '["Refused"]' --out evidence.json`、`... check --device-text session.txt --item c-1 --notes notes.json`；校验：`node --test "packs/skill/failure-attribution/**/*.test.ts"`。

检查设备引文时，成对的 CRLF 可以写成 LF。设备回显单独的回车时，可以引用它一侧的连续原文，或在 JSON 引文中用 `\r` 保留它。终端进度行重绘前后的文字不能拼成一句。
