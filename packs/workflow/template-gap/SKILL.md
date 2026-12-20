---
name: template-gap
description: Verify whether a test mindmap covers all required template v3 categories and whether each resolved command covers its required command categories, with Hub checking verbatim quotations, case ownership, and declared sets. Triggers on Chinese phrases like “模板查缺”, “检查脑图是否覆盖模板 v3 类别”, “检查命令类别覆盖缺口”, or “检查测试用例类别覆盖”.
---

# Template v3

The Hub calls no model. Meaning is `category_ids` or a per-case judgment. It checks structure, identity, a verbatim quotation, which case, and the set. A quotation is not the meaning. No keyword, synonym, or pattern. Do not map Functional to `functional`.

Colons, not `@`. Copy the registered case. One document: `knowledge:index:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&key=document&only=1001&fields=document,node,commands,command_identities,title,path_labels,object,command_tree_root`. `rec:` is the feed entry; `data.object` the case identity; `tree:` a tree entry.

1. list_task_packs, then the slot shape on the start_run receipt. Labels below are not a text-match rule. The required range of the 24 categories is in `tables/template-v3-coverage.json`.
2. start_run pack=template-gap. Documents: agile mind map or upload_file. product and build, and version, are top-level, not in parameters. One item per mind map. The default case_rule=marked. tagged: rerun with marked. Split a large batch.
3. Optional case_index: `knowledge:index:<product>:<build>?kind=case&key=document&only=<document id>&fields=document,node,commands,command_identities,title,path_labels,object,command_tree_root`. `only` is those ids, no upload. Do not merge same-path calls with different parameters.
4. Read the items. unclassified is a case that still lacks a category judgment, not a missing category. Per case: item, category_id, quote, producer (model_id, model_family_id). quote.identity is source_sha256, kityminder@1, selector, byte span from byte 0. quote.text is verbatim. An src `:from-to` is a fragment, not that span. No span: unknown. Do not guess, borrow, or normalize.
   `node '<mindmap格式目录>/tools/parse-model.ts' --source '<原件>' --out '<模型文件>'`
   Candidates: `[{"item":"<用例编号>","selector":"<节点>","text":"<显示原文>"}]`
   `node '<mindmap格式目录>/tools/locate-quotes.ts' --source '<原件>' --model '<模型文件>' --candidates '<候选>' --out '<结果>'`
   One hit: take it. Several: choose. None: check the source. Choice: `[{"ordinal":1,"category_id":"<类别>","statement":"<陈述>"}]` (quote_index from 0 if several). One `model-identity@1`, then `node '<技能目录>/tools/prepare-claims.ts' --located '<结果>' --choices '<选择>' --identity '<身份>' --out '<主张>'`. Private directory only.
5. slots.coverage is SlotClaim; data is one CategoryJudgment. An author's exact declaration still submits coverage:[]. Empty is not "classified". Fix the receipt and resubmit. An illegal original: the author corrects it, then a new run. Do not trim a tag.
6. While unclassified, repeat 4–5. Do not re-ask for a bound original. Reread as the receipt says. Missing identity: new producer, new run. Unconnected command: sync that document key and revision. Then hand the fact to the maintainer.
7. skipped is filled only from the user's explicit statement: category is the exact id, reason is the user's own words, optional document. command is a CommandIdentity, not a path string. It is not coverage. A document skip applies to every command identity of that document.
8. Missing only after the complete range is classified and it was not skipped. No command_identities or command_tree_root: not complete. State unseen, unread, unclassified, and skipped apart. The count is the whole set.
9. Finally relay only the accepted receipt and its limits: meaning stays the author's or the model's. The Hub checked the reference and the set. Do not say a passing reference check is a correct meaning.

## Categories (id, label, group). The reading text is in `tables/template-v3.json`.

| id | label | group |
| --- | --- | --- |
| functional | 功能测试 | test_type |
| configuration | 配置测试 | test_type |
| integration | 集成测试 | test_type |
| compatibility | 兼容性测试 | test_type |
| negative | 反向测试 | test_type |
| stress | 压力测试 | test_type |
| command_add | 命令的添加 | command |
| command_delete | 命令的删除 | command |
| command_modify | 命令的修改 | command |
| command_query | 命令的查询 | command |
| show_at_maximum | 最大配置下的 show | command |
| no_command | no 命令 | command |
| clear_command | clear 命令 | command |
| operation_log | 操作日志 | command |
| audit_log | 审计日志 | command |
| configuration_sync | 配置同步 | configuration |
| configuration_save | 配置保存 | configuration |
| configuration_restore | 配置恢复 | configuration |
| configuration_clear | 配置清除 | configuration |
| upgrade_new_to_new | 升级兼容：新版本之间 | upgrade |
| upgrade_old_to_new | 升级兼容：老版本到新版本 | upgrade |
| upgrade_new_to_old | 升级兼容：新版本到老版本 | upgrade |
| security | 安全 | other |
| database | 数据库 | other |

Feed: a read starts it. The projection may continue in the background. A missing fact is unknown. See `tables/knowledge-structure.json`.
