---
title: 4. 规则沙箱与确定性检查
parent: 组件开发指南
nav_order: 4
---

# 4. 规则沙箱与确定性检查

> 核心源码入口：[`hub/rules/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/rules/api.ts) · 检查使用统计辅助：[`hub/telemetry/usage.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/telemetry/usage.ts)

工作流里凡是“能用确定性规则算清楚的”，都应该写成一个校验函数交给 **`hub/rules` 沙箱**来执行——命令是否在锁定目录里、地址是否属于分配给本次运行的沙箱网段、每个变更步是否都有配对验证、清理动作是否挂在末尾。只有当规则本身不可靠时，才退给模型做独立判断。

---

## 一、纯函数契约与模块边界

每一个挂在 `requirements.json` 上的任务包检查模块，必须遵守极简的**无状态纯函数契约**：

- **导出签名**：`export default function (input: unknown): unknown`（Node 24 直接运行，仅限可擦除语法的 ESM TypeScript，禁 `enum`、命名空间和类参数属性）。
- **允许导入范围**：只可引用同包内函数、Node 内置纯计算模块（如 `node:crypto`）以及编译时声明的 `embeds` 内嵌技能代码；**严禁网络客户端、全局环境变量或跨任务包相对路径**（由 [`scanFunctions`](https://github.com/circle-platforms/circle-hub/blob/main/hub/rules/api.ts#L26) 在发布阶段扫描拦截）。
- **固定输出规范**：返回标准化的校验结论集合，列出每条核对是 `pass`、`fail` 还是 `inconc`，每条必须带精确 JSON Pointer（如 `/blocks/4/call/args/0`）、注册错误码（见 `contracts/codes.json`）与可执行的修复提示。

---

## 二、操作系统级隔离执行（Zero Network Egress）

Hub 绝不在主服务器进程里 `import()` 任何用户或团队提交的任务包代码，而是通过 [`callPackFunction`](https://github.com/circle-platforms/circle-hub/blob/main/hub/rules/api.ts#L19) 在受限子进程中执行：

1. **进程与权限模型隔离**：以独立 Node 24 子进程拉起，启用 `--permission` 权限模型收紧文件读写，只挂载当前工作包与只读输入负载。
2. **OS 级断网隔离**（[`osIsolationAvailable`](https://github.com/circle-platforms/circle-hub/blob/main/hub/rules/api.ts#L22)）：
   - **macOS**：通过 `sandbox-exec` 强制拒绝一切出站/入站网络套接字连接；
   - **Linux**：通过 `bwrap`（bubblewrap）或 AppArmor 隔离网络命名空间与文件系统视图（Windows 不在支持范围）。
3. **超时与资源熔断**：受 `SandboxLimits` 严格限制内存与运行时长；发生崩溃或超时时，沙箱绝不把异常当成校验通过，而是统一折叠成 `verdict: "error"` / `inconc` 交给运行引擎记录，并在服务重启时调用 `sweepOrphans` 清理孤儿进程。

---

## 三、在 Demo 中编写 `runbook-compile` 检查函数

来看我们 `runbook-compile` 变更规程编译示例里的两个典型纯检查函数：

### 1. 命令目录与前置参数检查（`functions/check-commands.ts` Pattern）

核心原则：**模型声明说“我用到了 `gateway listener https`”不算数，函数必须在沙箱里用冻结的 `catalog` 重新查树。**

```ts
// Pure pack check executed inside hub/rules sandbox (zero network, no side effects).
export interface CheckInput {
  item: string;
  plan: {
    blocks: Array<{
      id: string;
      kind: 'CONFIG' | 'SLEEP' | 'OBSERVE_ASSERT';
      cleanup?: boolean;
      call: { object: string; method: string; args: string[] };
    }>;
  };
  catalog_paths: string[]; // Locked tree paths resolved by Hub for this run
}

export default function (raw: unknown): unknown {
  const input = raw as CheckInput;
  const known = new Set(input.catalog_paths);
  const outcomes: Array<{
    item: string;
    pointer: string;
    verdict: 'pass' | 'fail';
    code?: string;
    message: string;
  }> = [];

  for (const [index, block] of input.plan.blocks.entries()) {
    if (block.kind === 'SLEEP' || block.call.method !== 'cli_config') continue;
    const commandLine = block.call.args[0] ?? '';
    const tokens = commandLine.trim().split(/\s+/).slice(0, 3);
    const treePath = `/commands/${tokens.join('/')}`;
    if (!known.has(treePath)) {
      outcomes.push({
        item: input.item,
        pointer: `/blocks/${index}/call/args/0`,
        verdict: 'fail',
        code: 'runbook-compile.unknown_command',
        message: `Command prefix "${tokens.join(' ')}" is absent from locked product tree ${treePath}`,
      });
    }
  }

  if (outcomes.length === 0) {
    outcomes.push({
      item: input.item,
      pointer: '/blocks',
      verdict: 'pass',
      message: 'All configured CLI blocks match the locked command catalog.',
    });
  }
  return outcomes;
}
```

### 2. 沙箱地址重绑与「配置 → 观察」因果图二分检查

在真实的规程编译场景里，设计文档里的地址往往是离线示例地址（如 `203.0.113.10`），上预发沙箱时必须按租约锁定的 `inventory` 替换为沙箱可达地址（如 `192.0.2.10`），同时保证**每一条业务 `CONFIG` 配置块都能通过 `causal_links` 指向位于它之后的 `OBSERVE_ASSERT` 观察块**（不能只改不验，也不能把末尾恢复用的 `cleanup: true` 伪装成最后一条业务观察）：

```ts
// Verify every non-cleanup CONFIG block reaches a later OBSERVE_ASSERT block.
export function verifyCausalGraph(
  blocks: Array<{ id: string; kind: string; cleanup?: boolean }>,
  causalLinks: Array<{ from: string; to: string }>,
): Array<{ pointer: string; message: string; verdict: 'fail' }> {
  const indexById = new Map(blocks.map((b, i) => [b.id, i]));
  const observeIds = new Set(blocks.filter((b) => b.kind === 'OBSERVE_ASSERT').map((b) => b.id));
  const problems: Array<{ pointer: string; message: string; verdict: 'fail' }> = [];

  for (const [idx, block] of blocks.entries()) {
    if (block.kind !== 'CONFIG' || block.cleanup === true) continue;
    const reached = causalLinks.some((edge) => {
      if (edge.from !== block.id || !observeIds.has(edge.to)) return false;
      const toIdx = indexById.get(edge.to);
      return toIdx !== undefined && toIdx > idx;
    });
    if (!reached) {
      problems.push({
        pointer: `/blocks/${idx}`,
        verdict: 'fail',
        message: `CONFIG block "${block.id}" lacks a causal link to a subsequent OBSERVE_ASSERT block.`,
      });
    }
  }
  return problems;
}
```

---

## 四、本地快速测试与离线复现

包作者不需要每次改动都重启整个 Hub。由于检查函数是纯粹的模块导出，直接在工作树里用 Node 24 测试运行器即可毫秒级跑完覆盖全部边界的单元测试：

```bash
node --test "packs/workflow/<你的包ID>/**/*.test.ts"
```

编写建议：
- 把报错信息按“**看到了什么（Observed）+ 允许的值（Allowed）+ 下一步怎么改（Next Action）**”组织，客户端编码代理就能根据指针一次修对，大幅节省修复轮次。
- 同时复用内置解释器注册表（[`INTERPRETERS`](https://github.com/circle-platforms/circle-hub/blob/main/hub/rules/api.ts#L9)）驱动常见表格规则（`quote@1`、`match_table` 等），不用在工作流里重复造轮子。

---

**下一章**：[5. 内容寻址引用与原句核验](05-refs-and-quotes.md) —— 搞懂 `src:` / `tree:` / `rec:` 怎么防止模型“幻觉式编造引用”。
