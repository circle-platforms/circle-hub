// The CIRCLE_HUB_* variables the Hub reads. This table is the single list; anything else under the prefix refuses to start,
// except the names only platform commands read (PLATFORM_ONLY_ENVIRONMENT), which are tolerated and never read here.

export const HUB_PREFIX = 'CIRCLE_HUB_';

/** Why the keychain names were retired and where the keys are now. Names the data root's variable, never its value. */
const KEY_FILES_MOVED =
  'Hub 不再使用 macOS 钥匙串：密钥库主密钥和操作令牌在每个平台上都存在数据根下的私有密钥文件里，目录 $CIRCLE_HUB_DATA_DIR/keys（0700，文件 0600），文件名由部署设置决定；删掉这个变量';
export const RETIRED_PREFIX = 'CIRCLE_SERVER_';

/**
 * Single CIRCLE_HUB_* names that were retired, with the text a refusal gives for them. Like the retired prefix they are
 * never read: a process that carries one, even empty, refuses to start. hub/platform/environment.ts keeps a copy (a test
 * keeps the two equal).
 */
export const RETIRED_NAMES = {
  // Decision 137 (2026-11-03): the macOS keychain is no longer used; both keys are files under the data root.
  CIRCLE_HUB_KEYCHAIN_SERVICE: KEY_FILES_MOVED,
  CIRCLE_HUB_KEYCHAIN_ACCOUNT: KEY_FILES_MOVED,
} as const;

/** Variable name -> Chinese description shown in configuration errors and generated documentation. */
export const HUB_ENVIRONMENT = {
  CIRCLE_HUB_SYNC_MAX_BATCH_BYTES:'单批同步对象规范字节上限，默认 8 MiB；实际值同时受 HTTP 请求预算约束',
  CIRCLE_HUB_SYNC_REQUESTS_PER_MINUTE:'每个账户每分钟的同步请求上限，默认 120 次',
  CIRCLE_HUB_DATA_DIR: '数据目录，绝对路径，必填；对象、密钥库和日志默认都在它下面',
  CIRCLE_HUB_LOG_DIR: '日志目录，绝对路径，默认是 <数据目录>/logs',
  CIRCLE_HUB_HOST: '监听地址，默认回环；指定内网地址时须同时声明允许主机',
  CIRCLE_HUB_MIN_CIRCLE_VERSION: '客户端连接到此 Hub 所需的最低 Circle 版本（MAJOR.MINOR.PATCH）；不设置则不限制',
  CIRCLE_HUB_ALLOWED_HOSTS: '允许的主机名或 IP 字面，以逗号分隔，不含端口、协议、路径或通配符',
  CIRCLE_HUB_PROXY_ORIGIN: '可选的 HTTPS 代理公开来源，必须属于允许主机且与直接 HTTP 监听权威不同',
  CIRCLE_HUB_PROXY_PEER: 'HTTPS 代理连接到 Hub 时的可信对端 IP，必须与代理来源同时配置',
  CIRCLE_HUB_PORT: '监听端口，必填，0 表示由系统分配',
  CIRCLE_HUB_HTTPS_HOST: '内置 HTTPS 的监听地址，默认回环；指定内网地址时须同时声明允许主机；只在设了 CIRCLE_HUB_HTTPS_PORT 时有效',
  CIRCLE_HUB_HTTPS_PORT: '内置 HTTPS 的监听端口，设了才开 HTTPS，0 表示由系统分配；证书和私钥在 <数据目录>/tls，由 circle-hub tls init 签发',
  CIRCLE_HUB_DATABASE_SOCKET_DIR: 'PostgreSQL 的 Unix 套接字目录，绝对路径；与 CIRCLE_HUB_DATABASE_HOST 二选一',
  CIRCLE_HUB_DATABASE_HOST: 'PostgreSQL 的回环地址；与 CIRCLE_HUB_DATABASE_SOCKET_DIR 二选一',
  CIRCLE_HUB_DATABASE_PORT: 'PostgreSQL 端口，默认 5432（用套接字时决定套接字文件名）',
  CIRCLE_HUB_DATABASE_NAME: '数据库名，默认 circle_hub',
  CIRCLE_HUB_DATABASE_USER: '数据库用户，默认 circle_hub；密码不从环境变量读取',
  CIRCLE_HUB_MAX_UPLOAD_BYTES: '单个上传或对象的字节上限，默认 33554432（32 MiB），最大 268435456（256 MiB）',
  CIRCLE_HUB_MAX_RECORD_BYTES: '单条记录正文（规范化 JSON）的字节上限，默认 268435456（256 MiB），最小 65536（64 KiB），最大 268435456（256 MiB）',
  CIRCLE_HUB_MAX_REQUEST_BYTES: '单个 HTTP 请求体的字节上限，默认按上传上限的 base64 长度再加 1 MiB，至少 48 MiB，最大 512 MiB',
  CIRCLE_HUB_MAX_ENTRY_INDEX_BYTES:'单条知识的索引词项逻辑字节上限，默认 1 MiB，可设 1 KiB 到 16 MiB',
  CIRCLE_HUB_MAX_MEMORY_DOCUMENT_BYTES:'单篇记忆的 UTF-8 正文字节上限，默认 24,000，可配置',
  CIRCLE_HUB_MAX_MEMORY_SPACE_BYTES:'每空间启用记忆的标题、目录与正文 UTF-8 总量上限，默认 48,000，可配置',
  CIRCLE_HUB_MAX_MEMORY_SPACE_DOCUMENTS:'每空间当前启用记忆的篇数上限，默认 20，可配置',
  CIRCLE_HUB_MAX_SPACE_INDEX_BYTES:'个人或团队当前版本的索引逻辑字节上限，用户写入受它约束，分别计量，默认 64 MiB，可设 1 KiB 到 4 GiB；历史引用仍占磁盘',
  CIRCLE_HUB_MAX_PRODUCT_INDEX_BYTES:'每个产品挂载当前版本的索引逻辑字节上限，只有同步写入，分别计量，默认 1 GiB，可设 1 KiB 到 16 GiB；历史引用仍占磁盘',
} as const;

export type HubEnvironmentName = keyof typeof HUB_ENVIRONMENT;

export type RetiredName = keyof typeof RETIRED_NAMES;

export function isRetiredName(name: string): name is RetiredName {
  return Object.hasOwn(RETIRED_NAMES, name);
}

export function isHubEnvironmentName(name: string): name is HubEnvironmentName {
  return Object.hasOwn(HUB_ENVIRONMENT, name);
}

/**
 * CIRCLE_HUB_* names only platform commands read: the values of hub/platform/environment.ts PLATFORM_VARIABLES that are
 * not in HUB_ENVIRONMENT (the platform's list is the source; a test keeps the two equal). loadConfig tolerates them and
 * never reads them, so an operator shell that sets them can still run `circle-hub serve`.
 */
export const PLATFORM_ONLY_ENVIRONMENT = {
  CIRCLE_HUB_LIBPQ_BIN: 'pg_dump 和 pg_restore 所在的目录（绝对路径），只有平台的备份、恢复和部署命令读取；circle-hub serve 不读',
} as const;

export type PlatformOnlyName = keyof typeof PLATFORM_ONLY_ENVIRONMENT;

export function isPlatformOnlyName(name: string): name is PlatformOnlyName {
  return Object.hasOwn(PLATFORM_ONLY_ENVIRONMENT, name);
}
