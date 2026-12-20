---
name: case-review-report
description: Aggregate accepted case-review-verify records and the target test mindmap after independent review to generate the final side-by-side comparison table and verify the overall review conclusion without binding a product line. Triggers on Chinese phrases like “生成评审终稿”, “汇总测试用例评审报告”, “输出脑图评审对照表”, or “出最终用例评审结论”.
---

# Final report (case-review-report)

The last step of every case review opens this report run. 不分块也 opens it; verifications then has one row.
The Hub builds the table from accepted records and the source text. It is a view of checked data, not a new judgment.
The first reviewer writes a short overall note and the reason for the level. Do not review again, and do not copy each case, finding or suggestion.

## 1. Start the run

- This workflow is not bound to a product line. Do not pass product, version or build to start_run, and do not put them in parameters.
- One verifications row per block: the verification run id, or omit it. When omitted, the Hub defaults to the case-review-verify run in the predecessor lineage. It resolves that run's accepted result to rec: and names it in the answer. Do not ask a person for a digest. If the run is missing, has no accepted submission, or is not a case-review-verify run, follow the correction. A rec:<digest> from the verification submit_result receipt is still allowed, with no # pointer. Every block must carry the full identity range that the first review froze and the verification took over. When an old record has no such Hub fact, redo the first review and the verification on the current version. Do not treat the blocks already present as the whole map.
- target is required and is the same mind map every block reviewed. When it is refused, follow the correction and use src:<digest>.
- case_rule, case_priority, group_priority, precondition_priority and the expected entries of the whole map must be the same on every block. The report may inherit precondition_priority when it does not write one. An explicit value must equal the frozen value (default 3, or null when turned off).
- The Hub reconciles expected, delivered, overlap and missing sets. An expected entry that entered no block is still missing. One case or one source node is delivered by only one block. When one block is unfinished and another has delivered, the delivered block stands.
- When the summary says a conclusion, a level, an entry, the identity range or the first review's Hub check snapshot is missing, do the action it names: finish that block's verification, or send the missing entries through first review and verification again, then open the report. Do not guess a conclusion. The full counts are also at #/items/0/fields/review_coverage.

The report entry is the first item (index 0). Copy its summary for the overall conclusion and level:
overall code <码>, level <等级> (the worst block's, copied). The Hub takes the worst across blocks. The first reviewer does not recompute or override it.

## 2. Submit a short review note

Handle every projected entry by the id on the receipt. When an entry has no slot, write slots: {}.
cross_item is exactly one conclusion claim: nature is judgment, and code and rank copy the overall conclusion and level. Do not add a second PASS, PARTIAL or FAIL.
statement is the short overall note and the reason for the level. grounds need not cite each finding and may be empty.
A gap in the evidence may be another row, code=gap. Its rank still copies the report's overall level. Do not grade the gap separately. Say which fact is missing and the next step. Reread and check an original that can be read. Finish work the model has not done. Do not file that as a completed gap. Do not submit a suggestion claim. The verifier already submitted suggestions, and the table lists them as they stand.

## 3. Read the review table

- The "完整的槽位模式" line of the start answer carries the run record's rec: reference. Use that reference. Do not assemble a digest by hand.
- get_nodes <运行记录>#/items/0/fields/review_tables.
- 有下一页, keep reading with the returned continuation until 读完. Do not treat a truncated page as the whole table. When the answer or the context cannot hold it, mark the part as section 4 says and hand over the authoritative record. Do not claim an unread part was read.
- From each page take only the original after the “原文…：” line and before the page-end note and the “追踪” line. The table is not JSON. Do not transcribe it into JSON.
- A continuation page's “（接上页：…）” is a protocol hint. Do not paste it into the table. When the page head says the text continues in the middle of a line, append it to that same line with no added newline. When it starts at the next line, keep the original newline.
- A sub-item in review_tables that has no finding folds to one line. The full table is on the same record at #/items/0/fields/review_tables_full, and only when the full table differs from the folded one. Otherwise review_tables is already the full table. The console run page also keeps the full text in the generic string fields.

## 4. Final answer

Paste every page of review_tables as it stands, one page after another, 一个字不改. Do not reorder or merge cells.
Read the frozen review_counts.characters first. total is the character count of the original. subitems gives each sub-item table's start/end in those characters. Use the counts against the original-text offsets from get_nodes. Do not count page heads, the 追踪 line or continuation hints as original text. Do not let the model guess the count.
When the current answer cannot hold all of it, paste only the complete sub-item tables that fit. The pasted prefix ends at end of table X, and the pasted character count is that end. Do not call a half line or a half cell a complete table. 一张完整表也放不下时，写已贴 0/N 张、0/T 个字符，不勉强截断。
Whenever the paste is not complete (a partial set of sub-items is still original text), end the GFM table with a blank line, then add this line and do not change it:
部分：已贴 X/N 张子项表，C/T 个原文字符；其余未贴，不代表没有问题。完整内容见控制台运行页 <运行页链接> 和本运行记录的 #/items/0/fields/review_tables_full；该字段不存在时 review_tables 本身就是完整表。
Do not omit that line, and do not stop in the middle of the table or a cell without it. Then still give the review note and the authoritative reference. Unpasted and unread ranges stay with the console and the original record.
Then write “## 评审意见” and paste the short report text and evidence gaps from the submission that was accepted.
The last line is the 控制台运行页. Mark anything else you add as “模型转述，未经校验”.

“Hub 检查” in the table lists only existing literal and catalog facts whose cause is classed against the source. Model findings and suggestions remain the verifier's judgment. The table head already names the model and the nature. Do not say the Hub verified business correctness.

A skip in this pack is not completion. handling=skipped needs a reason, goes on the list still to do, and continues this entry from the receipt or continues with the current run as predecessor. A skip does not drop a finding, a disposition, a conclusion or a level. When a judgment is missing, follow the correction and submit again. When the first review lacks a level, or the report lacks a block or has an undelivered entry, repair the named blocks or entries, then reopen the later run with the new receipt.

Feed: cases, defects, builds and specifications this pack reads through the Hub enter the feed automatically, with the locked sprout and the frozen sequence. A view reads the feed at that locked sprout and before that frozen sequence. Undeclared and contradictory versions are counted aside and stay out of the version diff. Circle adds, only through knowledge-contribution, the semantics the program cannot fill, with a verbatim quotation. Do not ask a person during the run. The structure contract is that workflow's tables/knowledge-structure.json, or the get_nodes root.
