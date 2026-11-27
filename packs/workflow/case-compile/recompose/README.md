# recompose

case-compile 用例重组子包，副本由 `../testing/gen-recompose.ts` 生成、`../testing/stage-recompose.ts` stage：
- `tools/download-run.ts`：下载运行与锁定知识树（带 `run_reference` 时写 `references.json`）。
- `tools/check-record.ts`：用冻结下载离线自检 `record`、`full_set` 与 `data` 形状（`quote@1` 与未接线检查留在 `hub_checks.not_run`）。
- `tools/submit-records.ts`：交 `recompose-record@1`；`--partial yes` 留 `run.items` 全序并给未写条目填 `slots.record: []`（`W07 R[3]`）。
限制与测试：本地缺少 `catalog-entry@1` 过滤、产出者与实时租约，`bad('')` 在 `hubOutcomes` 转为 `check_error` 未知；测试：`node --test "packs/workflow/case-compile/recompose/**/*.test.ts"`。

## 工具

```sh
node --test "packs/workflow/case-compile/recompose/**/*.test.ts"
```
