// What zod's Chinese locale says of a table or a record that does not have its shape (hub/rules/interpreters/define.ts): not a sentence of
// the Hub's sources, so it stands beside the catalogue. .github/checks/english-catalogue.test.ts asks zod itself for each.
import type { Catalogue } from '../../../contracts/src/sentences.ts';

const FORMATS: Catalogue = {
  电子邮件: 'e-mail address', URL: 'URL', 表情符号: 'emoji', UUID: 'UUID', ISO日期时间: 'ISO date and time', ISO日期: 'ISO date', ISO时间: 'ISO time', ISO时长: 'ISO duration',
  IPv4地址: 'IPv4 address', IPv6地址: 'IPv6 address', MAC地址: 'MAC address', IPv4网段: 'IPv4 range', IPv6网段: 'IPv6 range', base64编码字符串: 'base64 text', base64url编码字符串: 'base64url text',
  JSON字符串: 'JSON text', 'E.164号码': 'E.164 number', 信用卡号: 'credit card number', 货币代码: 'currency code',
};
const SIZES: Catalogue = { 字符: 'characters', 字节: 'bytes', 项: 'items', 个元素: 'elements' };

export const ZOD: Catalogue = {
  '无效输入': 'Invalid input',
  '无效输入：期望 {0}': 'Invalid input: expected {0}',
  '无效输入：期望 {0}，实际接收 {1}': 'Invalid input: expected {0}, received {1}',
  '无效输入：期望 instanceof {0}，实际接收 {1}': 'Invalid input: expected an instance of {0}, received {1}',
  '无效选项：期望以下之一 {0}': 'Invalid option: expected one of {0}',
  '数值过大：期望 {0}': 'Too big: expected {0}',
  '数值过小：期望 {0}': 'Too small: expected {0}',
  ...Object.fromEntries(Object.entries(SIZES).flatMap(([size, english]) => [[`数值过大：期望 {0} ${size}`, `Too big: expected {0} ${english}`], [`数值过小：期望 {0} ${size}`, `Too small: expected {0} ${english}`]])),
  '无效字符串：必须以 "{0}" 开头': 'Invalid text: it must start with "{0}"',
  '无效字符串：必须以 "{0}" 结尾': 'Invalid text: it must end with "{0}"',
  '无效字符串：必须包含 "{0}"': 'Invalid text: it must contain "{0}"',
  '无效字符串：必须满足正则表达式 {0}': 'Invalid text: it must match the pattern {0}',
  '无效数字：必须是 {0} 的倍数': 'Invalid number: it must be a multiple of {0}',
  '出现未知的键(key): {0}': 'Keys that are not allowed: {0}',
  '{0} 中的键(key)无效': 'Invalid key in {0}',
  '{0} 中包含无效值(value)': 'Invalid value in {0}',
  '无效{0}': 'Invalid {0}',
  ...Object.fromEntries(Object.entries(FORMATS).map(([format, english]) => [`无效${format}`, `Invalid ${english}`])),
  数字: 'number', 数组: 'array', '空值(null)': 'null',
};
