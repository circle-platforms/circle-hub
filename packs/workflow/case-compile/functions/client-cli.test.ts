import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertEnglish } from '../testing/english.ts';
import { formatClientCallError, parseHubOrigin } from './client-cli.ts';
import { englishCallError } from './text.ts';

const refusalOf = (value: string): unknown => { try { parseHubOrigin(value); } catch (error) { return error; } throw new Error(`${value} was accepted`); };

test('a wrong --hub is refused in Chinese by the tools of the workflow and in English by a tool of a model, with the correct form in both', () => {
  assert.equal(parseHubOrigin('https://hub.example.invalid/mcp'), 'https://hub.example.invalid');
  for (const [value, chinese, english] of [
    ['%HUB_URL%', "参数无效：--hub 不是可解析的绝对 URL。从当前 MCP 条目复制完整 http 或 https 地址后重试。位置：/hub。合法写法：--hub '<MCP 条目中的 http 或 https 地址>'。", '--hub is not an absolute URL'],
    ['ftp://hub.example.invalid', "参数无效：--hub 的协议不是 http 或 https。从当前 MCP 条目复制 http 或 https 地址，不使用文件或其他协议。位置：/hub。合法写法：--hub '<MCP 条目中的 http 或 https 地址>'。", 'ftp: instead of http: or https:'],
  ] as const) {
    const error = refusalOf(value), line = englishCallError(error);
    assert.equal(formatClientCallError(error), chinese);
    assertEnglish(line, value); assert.ok(line.includes(english) && line.includes("Expected: --hub '<"), line);
  }
});
