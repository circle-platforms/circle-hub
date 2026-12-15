---
name: operation-capture
description: In a client session the user has explicitly shared, a tool hook redacts, saves and uploads the full tool output, then hands the model's observation, step or common mistake, with a verbatim quotation, to a contribution run. For recording an operation that was done. Not for generating a fact, inferring a version, or capturing a session that was not shared.
---

# Capture an operation and integrate it

macOS and Linux only. Circle Hub and its workflows and skills do not run on Windows. On Windows the command errors and the hook does not capture.

Load it with `/skill operation-capture`. Installing the files, or only reading SKILL.md, does not start the hook. Sharing is off until this session turns it on. The skill does not read the client secret store, environment secrets or a real configuration. It does not upload a person's words, a model paraphrase, or another tool's original.

## 1. The user turns this session on

The user prepares a Hub token file used only for capture: one token, an ordinary file, mode 0600. The token is not written in a command, a proposal or the repository. Look up the session id with `/session`. The user runs this in their own terminal. The model does not run it:

```sh
node '<技能目录>/operation.ts' enable --session '<会话号>' --hub '<Hub MCP 地址>' --token-file '<令牌文件>'
```

Cleartext HTTP is allowed only for a loopback stand-in Hub. State is under `operation-capture/` in the client home, not in the work directory. When `CIRCLE_HOME` is unset, the client default home is used. Trimming, `~` and realpath match the client. The client does not pass the skill directory to the hook. The hook loads only `skills/operation-capture/` from that home, so the skill is installed there. A copy elsewhere, including `~/.agents/skills/`, is not found.

After it is on, the `after_tool` hook redacts the tool output and any literal occurrence of the current Hub token, saves the full UTF-8 original, appends a SHA-256 hash-chain list, and uploads it to the Hub with origin `client_captured`. The hook passes `captured_at`. A record without that field is kept, and the view says the capture time was not declared. The upload time is not the capture time. The model does not capture or upload. A row that cannot be fully redacted, whose scan is incomplete, whose Unicode is ill-formed, or that is over the limit, is not captured and is not truncated. The hook is silent toward the model. Errors are structural codes in the local log. An unknown network result is not “not uploaded”. A retry uses the idempotent upload.

Check at any time:

```sh
node '<技能目录>/operation.ts' status --session '<会话号>'
node '<技能目录>/operation.ts' verify --session '<会话号>'
node '<技能目录>/operation.ts' flush --session '<会话号>'
```

The user also runs recover and disable:

```sh
node '<技能目录>/operation.ts' recover --session '<会话号>'
node '<技能目录>/operation.ts' disable --session '<会话号>'
```

`disable` waits for a capture, upload or integration in progress. After it returns, those actions do not run. A pending upload retries only after sharing is turned on again. `recover` moves unregistered output and an incomplete list tail into local `recovery/` and shows the count. Those fragments are kept and not uploaded. They do not prove a complete capture. When the list changed, an original changed, or a file is unregistered, run recover first. Do not rebuild the chain to hide the change. Someone who can rewrite the state directory and recompute every digest can forge a self-consistent chain. This skill has no external trust anchor.

## 2. Read an uploaded original

`list` shows metadata, digests and upload references. `read` prints the local original, and only when that original has an upload receipt:

```sh
node '<技能目录>/operation.ts' list --session '<会话号>'
node '<技能目录>/operation.ts' read --session '<会话号>' --sha '<原件 SHA-256>'
```

Copy a quotation from the bytes `read` printed, not from a paraphrase in the session. One integration record quotes one original. Split a step that touches several originals.

## 3. The model writes only three kinds of proposal

One ordinary JSON file. `kind` is `observation`, `procedure` or `pitfall`. Anything else is not submitted. `session` is the shared session. `capture` is the uploaded original's digest. `path` is copied from the Hub tree. Each item may declare `device` and `bed`, strings only. When omitted, they follow the capture list's `targets.device` / `device_id` and `targets.bed` / `bed_id`. They must not conflict. A declared bed requires a device. When the run, or the booking it continues, froze the environment list, the Hub checks them. If only one environment contains the device, it fills `bed`. The same device name in several environments must name `bed`. The record names the device and the environment, not the lease. No proposal text may contain the current Hub token. That refuses the run before it starts. A single capture fills `upload.source.artifact`. When the same bytes were captured more than once, the item must also set `artifact`, chosen from `list`. If the list lacks that field, capture and upload again. Do not guess the capture time from the bytes or the order.

- observation: `statement`, `action`, `quote`. quote is `{line, text}` and text is verbatim.
- procedure: `statement`, `goal`, `steps`. Each step is `{text, quote: {line, text}}`.
- pitfall: `statement`, `phenomenon`, `suggestion`, `quote`.

```json
{
  "schema": "operation-integration@1",
  "session": "circle-synthetic",
  "items": [
    {
      "capture": "<64 位原件摘要>",
      "kind": "observation",
      "path": "/commands/system/show",
      "statement": "核对了 ORBIT 合成状态",
      "action": "执行合成状态检查",
      "quote": { "line": 1, "text": "ORBIT synthetic status: ready" }
    }
  ]
}
```

Do not write `object`, `binding`, `by`, `run`, `at`, `lease`, `version`, `build`, `line`, or any product version declaration. Do not change a quotation's whitespace, case, punctuation, width or Unicode form. One changed character is refused locally or at the Hub boundary.

## 4. Open a contribution run and submit

The operator chooses the product. Add `--build` only when the operator has given a build target. It locks start_run. It is never written into the proposal or the contribution. `--model` is the integrating model's exact identity, not a product version.

```sh
node '<技能目录>/operation.ts' submit --session '<会话号>' --proposals '<提案.json>' --product '<产品>' [--build '<操作者给定构建>'] --model '<整合模型身份>'
```

The script checks the whole list and every quotation, uploads an ordinary work list, opens a knowledge-contribution run, and from the run answer builds `code=assertion` and the matching `fed-*@1` shape using `product/root`. The Hub fills version, object, uploader and time. A non-acceptance is fixed from the original receipt. A non-zero exit does not mean the row was contributed. Receipts are appended, not overwritten.

The idempotency key covers this skill version, the model identity and the digest of the checked proposal. The same retry in the same context reuses the run the Hub recorded for that key, for the key's lifetime (24 hours by default). A different proposal opens its own run. After the lifetime, the same proposal may open a new run. Read the original receipt and the run first. When the result is unknown, an administrator checks it. Do not resubmit blindly. The key includes the skill version. A proposal another version submitted, or whose result is unknown, is not resubmitted blindly with this version. Restore the original version when that is required. If it cannot be confirmed, leave it unknown.
