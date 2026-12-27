# component-install 1.0.0

给整套预订的测试环境更新执行器组件，或者给它的测试主机装 Python 库。装哪一版由管理员在 Hub 上设为在用的安装包决定，成员不能指定。不生成内容，不调用模型。平时由用例编译在开编以前自己启动，所以要分配给所有能用用例编译的账户。

## 流程

1. 预订整台测试环境。`GET /run-export/<预订>/components` 列出和在用的安装包不同的，每一项的 `start` 就是开运行要写的 `inputs` 和 `parameters`。
2. 以预订为前驱开运行。`request` 槽只收 `kit:component:<组件名>` 和 `kit:libraries:<库名>`，不收上传的文件。请求文件（`component-install@1`）由 Hub 生成：在用的安装包、现在登记的规则、这次预订里第几次开安装运行。
3. 投影出一个条目，`component` 或 `libraries`，和网关报的条目同名。冻结的只有名字、版本、次数和摘要，不放请求和规则的内容。
4. 没有要填的槽。交一次 `{"item":"component","handling":"handled","slots":{}}`，Hub 就派发。运行开了一小时还没有派发的，不再派发。
5. 组件装好以后，由 Hub 登记新的执行器规则，然后作业才算结束（执行器定义的 `result.document`，见 `hub/dispatch/README.md`）。

## 执行器（管理员登记，不在本包）

`proof` 写 `package: component-install`、`requirement: install`、`slot: request`、`warrant_id: component-install.install@<本包版本>`、`plan_run: /plan_run`、`sha256: /sha256`、`items: /items`、`target: /bed/id`、`manifest_sha256: /bed/manifest_sha256`、`build: /build`、`generator: /generator`。本包升版以后 `warrant_id` 要跟着改。`input_documents` 写 `contract`，和同一套环境的用例执行器写同一份文档。`precheck_context.component` 和 `result.document` 的写法见 `hub/dispatch/README.md`。

另外还要这几项，缺了的话，网关拒收一次，Hub 就只能记成“结果不明”，这套环境要等管理员处理才能再用，拒收的是库也一样：

- `receipt.stage: /stage`、`receipt.reached_device: /reached_device`；`receipt.stages` 把 `kit_malformed`、`signature_invalid`、`digest_mismatch`、`family_other`、`restart_unset`、`lease`、`bed_busy`、`staging` 都写成 `target_rejected`。
- `premises.request_journal` 和 `premises.result_ownership`：这个网关版本的两份证明，写的是安装用的那把密钥的主体，不是跑用例的那一把。
- `poll_ms` 30000：换组件时网关要重启，读不到时重读三次，间隔要盖得住这段时间。`max_bytes` 8388608：回来的规则改动比跑用例的结果大。
- 登记用的密钥和跑用例的不是同一把。

先发布本包，再登记执行器：`contract` 槽要由已发布的工作流声明。

## 限制

- 安装包的签名由网关验，Hub 和本包都不验。
- 不证明装得上，也不证明装好以后用例跑得了：以作业结果为准。

## 检查

```sh
node packs/workflow/component-install/pack-files.ts --check
```
