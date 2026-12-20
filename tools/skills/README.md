# 在不同代理宿主中使用消息编写规范

可以把整个 [write-agent-messages skill 目录](../../packs/skill/write-agent-messages/) 复制到宿主支持的 skill 目录中。保留目录名、`SKILL.md` 和同层的 `references/`。项目级目录 `.agents/skills/` 可供支持这一约定的宿主发现，其中的 `write-agent-messages` 是指向上面那个目录的链接。Claude Code 的个人 skill 目录是 `~/.claude/skills/`。不同宿主采用自己的发现路径和调用方式。[Agent Skills 格式](https://agentskills.io/specification) · [Claude Code 的 skill 位置](https://code.claude.com/docs/en/skills#choose-where-skills-load)

Hub 开发以当前检出的仓库版本为准。[仓库开发说明](../../AGENTS.md) 指向该版本。工作目录和个人目录若都有同名 skill，确认宿主实际选择的路径。

## 导出给其他团队或自建宿主

在有项目依赖的仓库根目录运行以下命令。第一个产物包含标准 skill 目录，第二个产物将正文与参考页合成可直接读取的 Markdown。

```sh
node tools/skills/export-agent-messages.ts zip > write-agent-messages.zip
node tools/skills/export-agent-messages.ts markdown > write-agent-messages.md
```

只接收指令文本的宿主，可以在任务涉及消息编写或评审时，直接把单文件内容放入维护者选定的任务指令位置。业务输入和工具回包仍作为数据传入。读取规范不需要执行其中的示例，也不赋予工具或账号额外权限。

## 如何验收接入

先在 skill 清单中确认名称和来源，再主动加载正文以及这项任务用到的参考页。在测试会话中检查送给模型的实际消息。文件读取工具若截断输出，就按页单独读取并确认缺失的部分。对单文件模式，关闭 skill 发现和文件工具，再检查三部分正文是否都进入指令。这里检验的是规则送达。模型能否据此做对，需要另用工作样例判断。
