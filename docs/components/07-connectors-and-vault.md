---
title: 7. 只读连接器与凭据保险箱
parent: 组件开发指南
nav_order: 7
---

# 7. 只读连接器与凭据保险箱

> 核心源码入口：[`hub/connectors/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/connectors/api.ts) · 密钥变量与扫描：[`hub/records/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/records/api.ts)

Hub 上的产品知识与待核验输入往往来自企业内部真实系统（工单库、构建产物站、文档库）。为了避免编码代理直接在终端写 `curl` 脚本乱打内部接口、或者在日志/提交里泄露账号密码，Hub 用 **System 包 + 只读连接器 + Vault 凭据保险箱** 把外部数据源收敛进单一安全边界。

---

## 一、System 包规范：只许声明式只读路由

在 `packs/system/<id>/` 中开发的系统适配器包，严格遵守“**只读、白名单、无凭据**”三条原则：

1. **代码里不出现真实域名、IP 或账号**：仓库里的 System 包只声明相对路由模板、方法与参数校验规则，以及响应体的清洗/投影纯函数；真实地址与凭据只在部署时通过资源管理注入。
2. **仅限声明的 `GET` / 白名单只读路由**：连接器路由编译器（[`compileRoutes`](https://github.com/circle-platforms/circle-hub/blob/main/hub/connectors/api.ts#L21)）只放行明确列出的只读路径、参数正则与最大字节上限（`max_bytes`）；超出预算直接返回 `SOURCE_READ_LIMIT`，遇到未声明的跨域重定向直接返回 `SOURCE_REDIRECT_REFUSED`。
3. **凭据失败不重试（`TrialLoginStops`）**：对认证或登录失败绝不做盲目循环重试，避免触发外部系统风控封号，而是立即停下并将结果标为中性不可用，待管理员更换 Vault 密钥后再恢复。

### Demo：`packs/system/ticket-tracker` 路由声明片段

```json
{
  "schema": "system-routes@1",
  "routes": [
    {
      "id": "get_change_spec",
      "role": "subject",
      "method": "GET",
      "path": "/api/v1/changes/{ticket_id}",
      "params": {
        "ticket_id": { "type": "string", "pattern": "^CHG-[0-9]{1,8}$" }
      },
      "response": "json",
      "max_bytes": 1048576,
      "read": true
    }
  ]
}
```

---

## 二、失败披露准则与凭据脱敏（D05 R[3] & `Redactor`）

外部读取失败时，Hub 对调用者返回什么信息有非常严谨的安全分级（详见 `contracts/generated/protocol.ts` 中对 **D05 R[3]** 的定义）：

| 来源类别 | 目标不存在 | 存在但无权限 / 外部拒访 | 凭据失效 / 命中凭据扫描 / 他人私有空间 |
|---|---|---|---|
| **公共空间 / 产品知识 / 授权业务系统** | `SOURCE_ABSENT`（明确报不存在，附对象标识与读取时刻） | `SOURCE_NOT_PERMITTED`（明确报无授权，请管理员分配或开通权限） | `SOURCE_UNAVAILABLE`（仅点名系统级凭据失效，**绝不含内网地址与密钥原文**，真实细节仅写入管理员调用日志） |
| **其他成员的个人空间** | `SOURCE_UNAVAILABLE` | `SOURCE_UNAVAILABLE` | `SOURCE_UNAVAILABLE`（无论是否存在一律同形拒绝，防止侧信道探测） |

同时，**上传内容或连接器响应字节**在进入可读层之前都要经过 [`scanForCredentials`](https://github.com/circle-platforms/circle-hub/blob/main/hub/records/api.ts#L60) 与 `Redactor` 扫描：
- 上传件检出明文凭据：立即返回 `CREDENTIAL_IN_UPLOAD` 拒收；
- 响应体疑似包含凭据或敏感头：`read_tier` 降级或扣留，防止凭据被带入模型上下文窗口。

---

## 三、Vault 凭据保险箱与变量注入

所有需要访问外部系统、数据库口令或成员 Bot 的真实机密，绝不允许通过环境变量或 Git 配置文件传入（`CIRCLE_HUB_*` 环境守卫与平台层在 macOS/Linux 上统一使用数据根 `<数据根>/keys` 下的私有主密钥文件加密存储于数据库 Vault）：

```bash
# 1. 把外部系统凭据经标准输入写入 Vault（命令行参数里绝不出现密钥值）
export CIRCLE_HUB_DATA_DIR=/tmp/ch-demo/d
printf '%s\n' '<示例只读令牌>' | ./bin/circle-hub secret set \
  --name TICKET_READ_TOKEN \
  --reason "bind read-only ticket tracker connector"

# 2. 注册系统资源并用 ${secret:NAME} 占位符绑定凭据，同时按团队分配
./bin/circle-hub resource add ticket-prod \
  --system-pack ticket-tracker \
  --base-url https://tickets.example.invalid \
  --credential bearer='${secret:TICKET_READ_TOKEN}'

./bin/circle-hub resource assign ticket-prod --team platform-ops
```

在运行时，只有连接器在受控出口发请求时才会由 `RecordVariables` 从 Vault 解密注入请求头；回执、控制台导出（`exportConfigurationSnapshot`）与追踪日志中全部自动抹除或保留占位符引用。

---

**下一章**：[8. 分布式租约与任务派发](08-leases-and-dispatch.md) —— 当工作流需要独占共享沙箱、设备或外部执行器时，如何避免并发踩踏与状态污染。
