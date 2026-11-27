import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { LimitError } from './errors.ts';
import { WEAK_PASSWORDS } from './weak-passwords.ts';

// OWASP's scrypt baseline; bound concurrent derivations as each uses about 128 MiB. Further derivations wait their turn
// (several people may sign in at once); only an overlong queue is refused.
const OPTIONS = { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
const MAX_ACTIVE = 2, MAX_WAITING = 32;
let active = 0;
const waiting: Array<() => void> = [];
async function acquire(): Promise<void> {
  if (active < MAX_ACTIVE) { active++; return; }
  if (waiting.length >= MAX_WAITING) throw new LimitError('密码校验繁忙，请稍后重试');
  // The releasing derivation hands its slot over, so `active` stays unchanged.
  await new Promise<void>((resolve) => waiting.push(resolve));
}
function release(): void {
  const next = waiting.shift();
  if (next === undefined) active--; else next();
}
export const PASSWORD_POLICY_RULES = [
  '长度 12 至 256 个字符，不含控制字符（不强制大小写、数字或符号）',
  '不能全部为同一字符，也不能是简单连续递增或递减序列（如 123456789012、abcdefghijkl）',
  '不能包含当前用户名（不少于 3 个字符时）或服务名 circle-hub',
  '不能使用常见弱密码或常见键盘连击序列（如 password1234、qwertyuiop12）',
] as const;

const SERVICE_NAME = 'circle-hub';

function isSimpleSequentialRun(chars: readonly string[]): boolean {
  if (chars.length < 2) return false;
  let asc = true;
  let desc = true;
  for (let i = 1; i < chars.length; i++) {
    const prev = chars[i - 1]!.codePointAt(0)!;
    const curr = chars[i]!.codePointAt(0)!;
    const digitAsc = prev === 0x39 && curr === 0x30;
    const digitDesc = prev === 0x30 && curr === 0x39;
    if (curr !== prev + 1 && !digitAsc) asc = false;
    if (curr !== prev - 1 && !digitDesc) desc = false;
    if (!asc && !desc) return false;
  }
  return true;
}

/** Validates a user-chosen password per NIST SP 800-63B Memorized Secrets; system-generated initial passwords bypass this check. */
export function passwordPolicyProblem(password: string, options: { username?: string } = {}): string | null {
  if (!validPassword(password)) return '新密码须为 12 至 256 个字符，不含控制字符';
  const normalized = password.normalize('NFKC').toLowerCase();
  const chars = [...normalized];
  if (new Set(chars).size === 1) return '新密码不能全部使用同一个字符';
  if (isSimpleSequentialRun(chars)) return '新密码不能使用简单的连续字符序列';
  if (normalized.includes(SERVICE_NAME)) return '新密码不能包含服务名 circle-hub';
  const cleanUser = options.username?.normalize('NFKC').toLowerCase();
  if (cleanUser !== undefined && [...cleanUser].length >= 3 && normalized.includes(cleanUser)) {
    return '新密码不能包含当前用户名';
  }
  if (WEAK_PASSWORDS.has(normalized)) return '新密码过于常见，请换一个更不易被猜到的密码';
  return null;
}

export const initialPassword = (): string => randomBytes(18).toString('base64url');
export function validPassword(password: string): boolean {
  return typeof password === 'string' && password.length <= 1024 && password.isWellFormed() && [...password].length >= 12 && [...password].length <= 256 && !/[\p{Cc}]/u.test(password);
}
async function derive(password: string, salt: Buffer): Promise<Buffer> {
  await acquire();
  try {
    return await new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 32, OPTIONS, (error, key) => error ? reject(error) : resolve(key)));
  } finally { release(); }
}
export async function hashPassword(password: string): Promise<string> {
  if (!validPassword(password)) throw new TypeError('passwords must contain 12 to 256 characters without control characters');
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `scrypt$131072$8$1$${salt.toString('hex')}$${key.toString('hex')}`;
}
export async function matchesPassword(password: string, hash: string | null): Promise<boolean> {
  if (typeof password !== 'string' || password.length > 1024 || !password.isWellFormed()) return false;
  const parts = hash === null ? null : /^scrypt\$131072\$8\$1\$([0-9a-f]{32})\$([0-9a-f]{64})$/.exec(hash);
  const key = await derive(password, parts ? Buffer.from(parts[1], 'hex') : Buffer.alloc(16));
  return timingSafeEqual(key, parts ? Buffer.from(parts[2], 'hex') : Buffer.alloc(32)) && parts !== null;
}
