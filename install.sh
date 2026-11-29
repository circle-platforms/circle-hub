#!/usr/bin/env bash
# One-click installer of circle-hub (owner decision 123): macOS and Linux only.
#
#   curl -fsSL https://raw.githubusercontent.com/circle-platforms/circle-hub/main/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/circle-platforms/circle-hub/main/install.sh | bash -s -- --https-host 192.0.2.20
#
# It downloads the release bundle for this machine (Node 24, the Hub with its dependencies and PostgreSQL), checks it
# against the SHA-256 list of the GitHub release, and sets the Hub up with its own commands: init (HTTP on loopback, HTTPS
# on the given address), key init, tls init, deploy --bundle, and init-admin with a password on stdin when no admin exists. The first
# administrator's username defaults to admin (an empty answer at the prompt, or --admin-user), and its password is optional. Run again to upgrade: deploy backs up, migrates and
# rolls back on failure. macOS: the current user and a LaunchAgent. Linux: a dedicated `circle-hub` account with its
# systemd user service (lingering), bubblewrap and the Hub's AppArmor policy for the pack sandbox; root (sudo) is needed
# for those steps only. On both, the vault master key and the operator token are private files under the data root's keys
# directory (decision 137: no keychain). Nothing else on the machine is changed.
set -euo pipefail
set +x

REPO="${CIRCLE_HUB_INSTALL_REPO:-circle-platforms/circle-hub}"
VERSION=""
BUNDLE_FILE=""
ENVIRONMENT="production"
HTTP_PORT="7420"
HTTPS_PORT="7443"
HTTPS_HOST=""
EXTRA_HOSTS=""
DRY_RUN=0
HUB_INSTALL_ADMIN_NAME=""
HUB_INSTALL_PASSWORD_STDIN=0

say() { printf '%s\n' "$*"; }
fail() { printf '错误：%s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
用法：install.sh [选项]
  --version <x.y.z>        安装指定版本（默认最新发行版）
  --https-host <内网 IP>    在这个内网地址上开 HTTPS，供浏览器和其他电脑上的 Circle 访问（默认只在本机）
  --hostname <名字>         另外允许的主机名（可重复，例如 hub.example.lan；证书也会覆盖它）
  --https-port <端口>       HTTPS 端口（默认 7443）
  --port <端口>             本机 HTTP 端口（默认 7420，只监听 127.0.0.1）
  --environment <类别>      环境类别 test、shared 或 production（默认 production）
  --bundle <文件>           用本地的发布包代替下载（同目录下要有 SHA256SUMS）
  --admin-user <用户名>     没有管理员时使用的用户名；省略时交互询问，直接回车即为 admin
  --password-stdin          初始化管理员的密码从标准输入读取；空输入则生成初始密码
  --dry-run                只显示要做什么，不改动任何东西
环境变量：
  CIRCLE_HUB_LIBPQ_BIN=<目录>  备份用的 PostgreSQL 18 pg_dump 和 pg_restore 所在的绝对目录（默认 macOS 用 Homebrew 的 libpq，Linux 用 postgresql-client-18）
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version) VERSION="${2:?}"; shift 2 ;;
    --https-host) HTTPS_HOST="${2:?}"; shift 2 ;;
    --hostname) EXTRA_HOSTS="${EXTRA_HOSTS:+${EXTRA_HOSTS},}${2:?}"; shift 2 ;;
    --https-port) HTTPS_PORT="${2:?}"; shift 2 ;;
    --port) HTTP_PORT="${2:?}"; shift 2 ;;
    --environment) ENVIRONMENT="${2:?}"; shift 2 ;;
    --bundle) BUNDLE_FILE="${2:?}"; shift 2 ;;
    --admin-user) HUB_INSTALL_ADMIN_NAME="${2:?}"; shift 2 ;;
    --password-stdin) HUB_INSTALL_PASSWORD_STDIN=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; fail "不认识的选项：$1" ;;
  esac
done

case "${ENVIRONMENT}" in test|shared|production) ;; *) fail "环境类别只能是 test、shared 或 production" ;; esac
for port in "${HTTP_PORT}" "${HTTPS_PORT}"; do
  case "$port" in ''|*[!0-9]*) fail "端口要是数字：$port" ;; esac
done
[ "${HTTP_PORT}" != "${HTTPS_PORT}" ] || fail "HTTP 和 HTTPS 端口不能相同"

# ---------------------------------------------------------------- this machine

OS="${CIRCLE_HUB_INSTALL_OS:-$(uname -s)}"
ARCH="${CIRCLE_HUB_INSTALL_ARCH:-$(uname -m)}"
case "${OS}" in
  Darwin) OS=darwin ;;
  Linux) OS=linux ;;
  *) fail "circle-hub 只支持 macOS 和 Linux，这台机器是 ${OS}" ;;
esac
case "${ARCH}" in
  arm64|aarch64) ARCH=arm64 ;;
  x86_64|amd64) ARCH=x64 ;;
  *) fail "不支持的处理器架构：${ARCH}（只有 arm64 和 x64 的发布包）" ;;
esac
PLATFORM="${OS}-${ARCH}"

ALLOWED=""
if [ -n "${HTTPS_HOST}" ]; then
  case "${HTTPS_HOST}" in
    127.*|::1|0.0.0.0|::) fail "--https-host 要写这台机器的内网 IP；只在本机访问时不用这个选项" ;;
  esac
  ALLOWED="${HTTPS_HOST}${EXTRA_HOSTS:+,${EXTRA_HOSTS}}"
elif [ -n "${EXTRA_HOSTS}" ]; then
  fail "--hostname 要和 --https-host 一起用"
fi

run() {
  if [ "${DRY_RUN}" = 1 ]; then printf '将执行：%s\n' "$*"; else "$@"; fi
}

SUDO=""
if [ "${OS}" = linux ]; then
  [ -d /run/systemd/system ] || [ "${DRY_RUN}" = 1 ] || fail "这台 Linux 没有运行 systemd；Hub 的服务需要 systemd"
  if [ "$(id -u)" = 0 ]; then SUDO=""; else
    command -v sudo >/dev/null 2>&1 || fail "Linux 上要用 root 或 sudo 建立服务账户和沙箱策略"
    SUDO="sudo"
  fi
fi

if [ "${OS}" = darwin ]; then
  DATA="${CIRCLE_HUB_DATA_DIR:-${HOME}/Library/Application Support/circle-hub}"
  WRAPPER_DIR="${HOME}/.local/bin"
else
  # The platform's data root of the circle-hub account (hub/platform/layout.ts defaultDataRoot), composed the same way.
  SYSTEM_STATE=/var
  DATA="${SYSTEM_STATE}/lib/circle-hub"
  WRAPPER_DIR="/usr/local/bin"
fi
RUNTIME="${DATA}/runtime"

# BEGIN preflight checks
installer_existing_settings() {
  local settings="${DATA}/config/platform.json"
  if [ "${OS}" = darwin ] || [ "${DRY_RUN}" = 1 ]; then
    [ -f "${settings}" ]
  elif id circle-hub >/dev/null 2>&1; then
    if [ -z "${SUDO}" ]; then runuser -u circle-hub -- test -f "${settings}"
    else sudo -u circle-hub -H test -f "${settings}"; fi
  else
    return 1
  fi
}

installer_port_occupied() {
  local host="$1" port="$2"
  if [ "${OS}" = darwin ]; then
    if [ -x /usr/sbin/lsof ]; then
      local lines line
      lines="$(/usr/sbin/lsof -nP -iTCP:"${port}" -sTCP:LISTEN -F n 2>/dev/null || true)"
      while IFS= read -r line; do
        case "${line}" in
          n\*:"${port}"|n0.0.0.0:"${port}"|n\[::\]:"${port}")
            return 0 ;;
          n"${host}:${port}"|n\["${host}"\]:"${port}")
            return 0 ;;
          n127.0.0.1:"${port}"|n\[::1\]:"${port}")
            if [ "${host}" = "127.0.0.1" ]; then return 0; fi ;;
        esac
      done <<< "${lines}"
    fi
    if command -v nc >/dev/null 2>&1 && nc -z -G 1 -w 1 "${host}" "${port}" >/dev/null 2>&1; then
      return 0
    fi
    return 1
  fi
  local hex
  hex="$(printf '%04X' "${port}")"
  if awk -v target="${hex}" 'NR > 1 { split($2, a, ":"); if (a[2] == target && $4 == "0A") found=1 } END { exit (found ? 0 : 1) }' /proc/net/tcp /proc/net/tcp6 2>/dev/null; then
    return 0
  fi
  if command -v nc >/dev/null 2>&1; then
    if command -v timeout >/dev/null 2>&1; then
      timeout 2 nc -z -w 1 "${host}" "${port}" >/dev/null 2>&1 && return 0 || true
    elif nc -z -w 1 "${host}" "${port}" >/dev/null 2>&1; then
      return 0
    fi
  fi
  return 1
}

installer_preflight() {
  local https_addr="${HTTPS_HOST:-127.0.0.1}"
  if installer_existing_settings; then
    say "检测到已有 Hub 部署（${DATA}/config/platform.json）：这次重跑安装脚本会按原有数据与端口原地升级，不覆盖已有数据；若当前仍有编译运行，升级部署阶段会等待结束或拒绝直接停机。"
    say "如需更改端口或内网地址，请在停机维护时修改 ${DATA}/config/platform.json 并重跑 circle-hub service install（这次传入的 --port/--https-port 不会修改已有部署）。"
    return 0
  fi
  if [ "${DRY_RUN}" = 1 ]; then
    say "将检查是否已有部署（${DATA}/config/platform.json），并探测端口 127.0.0.1:${HTTP_PORT}、${https_addr}:${HTTPS_PORT} 是否空闲"
    return 0
  fi
  local occupied=""
  if installer_port_occupied 127.0.0.1 "${HTTP_PORT}"; then
    occupied="127.0.0.1:${HTTP_PORT}"
  fi
  if installer_port_occupied "${https_addr}" "${HTTPS_PORT}"; then
    occupied="${occupied:+${occupied}、}${https_addr}:${HTTPS_PORT}"
  fi
  if [ -n "${occupied}" ]; then
    fail "全新安装需要的端口已被占用：${occupied}。换端口重新安装请加 --port <HTTP端口> 和/或 --https-port <HTTPS端口>；若是升级已有 Hub 实例，请确认 CIRCLE_HUB_DATA_DIR（或原安装数据目录）指向包含 config/platform.json 的现有数据目录"
  fi
}
# END preflight checks
installer_preflight

# ---------------------------------------------------------------- the bundle

WORK="$(mktemp -d)"
HUB_INSTALL_UNPACK=""
trap 'if [ -n "${HUB_INSTALL_UNPACK}" ]; then as_hub rm -rf "${HUB_INSTALL_UNPACK}"; fi; rm -rf "${WORK}"' EXIT

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

if [ -n "${BUNDLE_FILE}" ]; then
  [ -f "${BUNDLE_FILE}" ] || fail "没有这个发布包：${BUNDLE_FILE}"
  SUMS="$(dirname "${BUNDLE_FILE}")/SHA256SUMS"
  [ -f "${SUMS}" ] || fail "发布包旁边没有 SHA256SUMS：${SUMS}"
  NAME="$(basename "${BUNDLE_FILE}")"
  cp "${BUNDLE_FILE}" "${WORK}/${NAME}"
  cp "${SUMS}" "${WORK}/SHA256SUMS"
else
  if [ -z "${VERSION}" ]; then
    VERSION="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" | sed -n 's/.*"tag_name": *"v\{0,1\}\([^"]*\)".*/\1/p' | head -n1)"
    [ -n "${VERSION}" ] || fail "查不到最新发行版；用 --version 指定版本"
  fi
  NAME="circle-hub-${VERSION}-${PLATFORM}.tar.gz"
  BASE="https://github.com/${REPO}/releases/download/v${VERSION}"
  say "下载 ${NAME}"
  if [ "${DRY_RUN}" = 1 ]; then
    say "将下载：${BASE}/${NAME} 和 ${BASE}/SHA256SUMS"
  else
    curl -fL --progress-bar -o "${WORK}/${NAME}" "${BASE}/${NAME}" || fail "下载失败：${BASE}/${NAME}（这个版本可能没有一键安装包：一键安装从 0.4.0 起，用 --version 指定）"
    curl -fsSL -o "${WORK}/SHA256SUMS" "${BASE}/SHA256SUMS" || fail "下载失败：${BASE}/SHA256SUMS"
  fi
fi

if [ "${DRY_RUN}" != 1 ]; then
  EXPECTED="$(awk -v name="${NAME}" '$2 == name { print $1 }' "${WORK}/SHA256SUMS")"
  [ -n "${EXPECTED}" ] || fail "SHA256SUMS 里没有 ${NAME}"
  ACTUAL="$(sha256_of "${WORK}/${NAME}")"
  [ "${EXPECTED}" = "${ACTUAL}" ] || fail "${NAME} 的 SHA-256 不符（期望 ${EXPECTED}，实际 ${ACTUAL}）：不安装"
  say "已核对 SHA-256：${ACTUAL}"
fi
BUNDLE_DIR_NAME="${NAME%.tar.gz}"

# ---------------------------------------------------------------- per system

# Every deploy backs the database up first with pg_dump and pg_restore of the server's major version (PostgreSQL 18):
# those in CIRCLE_HUB_LIBPQ_BIN when it is set, else the system's (Homebrew's libpq, postgresql-client-18).
LIBPQ_BIN="${CIRCLE_HUB_LIBPQ_BIN:-}"
pg18() { [ -x "$1/pg_dump" ] && [ -x "$1/pg_restore" ] && "$1/pg_dump" --version 2>/dev/null | grep -q ' 18\.'; }
if [ -n "${LIBPQ_BIN}" ]; then
  case "${LIBPQ_BIN}" in /*) ;; *) fail "CIRCLE_HUB_LIBPQ_BIN 要是绝对路径：${LIBPQ_BIN}" ;; esac
  pg18 "${LIBPQ_BIN}" || fail "CIRCLE_HUB_LIBPQ_BIN 里没有 PostgreSQL 18 的 pg_dump 和 pg_restore：${LIBPQ_BIN}"
fi

if [ "${OS}" = darwin ]; then
  if [ -z "${LIBPQ_BIN}" ]; then
    for candidate in /opt/homebrew/opt/libpq/bin /usr/local/opt/libpq/bin; do
      if pg18 "${candidate}"; then LIBPQ_BIN="${candidate}"; break; fi
    done
  fi
  if [ -z "${LIBPQ_BIN}" ]; then
    if command -v brew >/dev/null 2>&1; then
      say "安装备份要用的 PostgreSQL 客户端（Homebrew 的 libpq）"
      run brew install libpq
      LIBPQ_BIN="$(brew --prefix libpq 2>/dev/null)/bin"
    elif [ "${DRY_RUN}" != 1 ]; then
      fail "部署前要先备份数据库，需要 PostgreSQL 18 的 pg_dump 和 pg_restore：先安装 Homebrew（https://brew.sh），再重新运行；或把 CIRCLE_HUB_LIBPQ_BIN 设成它们所在的绝对目录再运行"
    fi
  fi
fi
BUNDLE="${RUNTIME}/bundles/${BUNDLE_DIR_NAME}-<commit>"
NODE="${BUNDLE}/node/bin/node"
SETUP_HUB="${BUNDLE}/app/bin/circle-hub"

# Runs a command as the account that owns the data directory: this user on macOS, circle-hub on Linux. A function, not an
# array: macOS ships bash 3.2, where an empty array is an unbound variable under set -u.
as_hub() {
  if [ "${OS}" = darwin ]; then "$@"
  elif [ -z "${SUDO}" ]; then runuser -u circle-hub -- env HOME="${DATA}" "$@"
  else sudo -u circle-hub -H "$@"; fi
}
run_as_hub() {
  if [ "${DRY_RUN}" = 1 ]; then printf '将以数据目录的账户执行：%s\n' "$*"; else as_hub "$@"; fi
}
hub() { run_as_hub "${NODE}" "${SETUP_HUB}" "$@"; }

# BEGIN administrator bootstrap
# The first administrator's default username: DEFAULT_ADMIN_NAME of hub/records/api.ts (a test keeps the two equal).
HUB_INSTALL_DEFAULT_ADMIN_NAME=admin
# The terminal the prompts use (the tests point it at a scratch file).
HUB_INSTALL_TTY=/dev/tty
installer_has_terminal() { (: < "${HUB_INSTALL_TTY}") 2>/dev/null; }

installer_prompt_admin() {
  if [ -z "${HUB_INSTALL_ADMIN_NAME}" ]; then
    printf '管理员用户名（默认 %s，直接回车即用）：' "${HUB_INSTALL_DEFAULT_ADMIN_NAME}" >> "${HUB_INSTALL_TTY}"
    IFS= read -r HUB_INSTALL_ADMIN_NAME < "${HUB_INSTALL_TTY}" || fail "没有读到管理员用户名；可用 circle-hub init-admin [<用户名>] 或 circle-hub setup-code 完成初始化"
    HUB_INSTALL_ADMIN_NAME="${HUB_INSTALL_ADMIN_NAME:-${HUB_INSTALL_DEFAULT_ADMIN_NAME}}"
  fi
  if [ "${HUB_INSTALL_PASSWORD_STDIN}" != 1 ]; then
    while :; do
      printf '管理员密码（可选；留空将生成初始密码，首次登录必须修改）：' >> "${HUB_INSTALL_TTY}"
      IFS= read -r -s HUB_INSTALL_ADMIN_PASSWORD < "${HUB_INSTALL_TTY}" || fail "没有读到管理员密码；可用 circle-hub init-admin [<用户名>] 或 circle-hub setup-code 完成初始化"
      printf '\n' >> "${HUB_INSTALL_TTY}"
      if [ -z "${HUB_INSTALL_ADMIN_PASSWORD}" ] || { [ "${#HUB_INSTALL_ADMIN_PASSWORD}" -ge 12 ] && [ "${#HUB_INSTALL_ADMIN_PASSWORD}" -le 256 ]; }; then break; fi
      say "密码须为 12 至 256 个字符"
    done
  fi
}

ensure_administrator() {
  HUB_INSTALL_ADMIN_CREATED=0
  HUB_INSTALL_ADMIN_PASSWORD=""
  if [ "${DRY_RUN}" = 1 ]; then
    say "将检查数据库中是否已有管理员；没有时询问管理员用户名（默认 ${HUB_INSTALL_DEFAULT_ADMIN_NAME}）和可选密码；密码通过标准输入交给 init-admin --password-stdin，不进入命令参数"
    return
  fi
  local users status
  users="$(as_hub env CIRCLE_HUB_DATA_DIR="${DATA}" "${NODE}" "${SETUP_HUB}" user list --json < /dev/null)" || fail "无法读取管理员账户；核对数据库后重跑，或用 circle-hub init-admin [<用户名>]、circle-hub setup-code 完成初始化"
  # Exit 10 means a valid listing without an administrator. An unreadable listing must never trigger initialization.
  # The bundle's Node lives in the service account's data root, so only that account may run it (Linux: mode 0700).
  if printf '%s\n' "${users}" | as_hub "${NODE}" -e 'try { const users = JSON.parse(require("node:fs").readFileSync(0,"utf8")); if (!Array.isArray(users) || users.some(u => !u || typeof u.role !== "string")) process.exit(11); process.exit(users.some(u => u.role === "admin") ? 0 : 10); } catch { process.exit(11); }'; then
    return
  else
    status=$?
    [ "${status}" = 10 ] || fail "管理员账户列表格式不正确；核对数据库后重跑，或用 circle-hub init-admin [<用户名>]、circle-hub setup-code 完成初始化"
  fi
  if installer_has_terminal; then
    installer_prompt_admin
  elif [ -z "${HUB_INSTALL_ADMIN_NAME}" ]; then
    fail "数据库中还没有管理员，当前没有终端且未给 --admin-user；请用 circle-hub init-admin [<用户名>] 或 circle-hub setup-code 完成初始化"
  fi
  if [ "${HUB_INSTALL_PASSWORD_STDIN}" = 1 ]; then
    as_hub env CIRCLE_HUB_DATA_DIR="${DATA}" "${NODE}" "${SETUP_HUB}" init-admin "${HUB_INSTALL_ADMIN_NAME}" --password-stdin || fail "管理员初始化未完成；可重跑安装，或用 circle-hub init-admin [<用户名>]、circle-hub setup-code 完成初始化"
  else
    if ! printf '%s\n' "${HUB_INSTALL_ADMIN_PASSWORD}" | as_hub env CIRCLE_HUB_DATA_DIR="${DATA}" "${NODE}" "${SETUP_HUB}" init-admin "${HUB_INSTALL_ADMIN_NAME}" --password-stdin; then
      unset HUB_INSTALL_ADMIN_PASSWORD
      fail "管理员初始化未完成；可重跑安装，或用 circle-hub init-admin [<用户名>]、circle-hub setup-code 完成初始化"
    fi
  fi
  unset HUB_INSTALL_ADMIN_PASSWORD
  HUB_INSTALL_ADMIN_CREATED=1
}
# END administrator bootstrap

commit_in() { as_hub sed -n 's/.*"commit": *"\([0-9a-f]*\)".*/\1/p' "$1" 2>/dev/null | head -n1 || true; }

if [ "${OS}" = linux ]; then
  if command -v apt-get >/dev/null 2>&1; then
    say "安装包函数沙箱需要的 bubblewrap、AppArmor 工具，和备份要用的 PostgreSQL 18 客户端"
    run ${SUDO} apt-get update -qq
    run ${SUDO} apt-get install -y bubblewrap apparmor ca-certificates curl
    if [ -z "${LIBPQ_BIN}" ] && ! pg18 /usr/lib/postgresql/18/bin; then
      if ! run ${SUDO} apt-get install -y postgresql-client-18; then
        say "系统软件源里没有 postgresql-client-18：加入 PostgreSQL 官方 apt 源（apt.postgresql.org）"
        CODENAME="$(. /etc/os-release && printf '%s' "${VERSION_CODENAME:-}")"
        [ -n "${CODENAME}" ] || fail "无法确定发行版代号；请手动安装 PostgreSQL 18 客户端后重试"
        run ${SUDO} install -d /usr/share/postgresql-common/pgdg
        run ${SUDO} curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
        if [ "${DRY_RUN}" != 1 ]; then
          printf 'deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt %s-pgdg main\n' "${CODENAME}" | ${SUDO} tee /etc/apt/sources.list.d/pgdg.list >/dev/null
        fi
        run ${SUDO} apt-get update -qq
        run ${SUDO} apt-get install -y postgresql-client-18
      fi
    fi
  else
    say "注意：这台机器没有 apt-get；请自行安装 PostgreSQL 18 客户端（pg_dump、pg_restore，装在别处时用 CIRCLE_HUB_LIBPQ_BIN 指出目录），以及包函数沙箱要的 /usr/bin/bwrap、/usr/bin/aa-exec 和 apparmor_parser"
  fi
  LIBPQ_BIN="${LIBPQ_BIN:-/usr/lib/postgresql/18/bin}"
  if ! id circle-hub >/dev/null 2>&1; then
    say "建立服务账户 circle-hub（数据目录 ${DATA}）"
    run ${SUDO} useradd --system --home-dir "${DATA}" --create-home --shell /usr/sbin/nologin circle-hub
  fi
  run ${SUDO} chmod 700 "${DATA}"
  run ${SUDO} loginctl enable-linger circle-hub
  if [ "${DRY_RUN}" != 1 ]; then
    ${SUDO} systemctl start "user@$(id -u circle-hub).service"
  fi
fi

# BEGIN bundle staging
say "解开发布包"
run_as_hub mkdir -p "${RUNTIME}/bundles" "${RUNTIME}/downloads"
if [ "${DRY_RUN}" != 1 ]; then
  DOWNLOAD="${RUNTIME}/downloads/${NAME}"
  if [ "${OS}" = linux ]; then
    ${SUDO} install -o circle-hub -m 0600 "${WORK}/${NAME}" "${DOWNLOAD}"
  else
    install -m 0600 "${WORK}/${NAME}" "${DOWNLOAD}"
  fi
  # Never extract over an existing bundle: it may supply the Node of the running service or of a rollback.
  HUB_INSTALL_UNPACK="$(as_hub mktemp -d "${RUNTIME}/bundles/.unpack.XXXXXX")"
  as_hub tar -x -z -f "${DOWNLOAD}" -C "${HUB_INSTALL_UNPACK}"
  HUB_INSTALL_BUNDLE_SOURCE="${HUB_INSTALL_UNPACK}/${BUNDLE_DIR_NAME}"
  as_hub test -f "${HUB_INSTALL_BUNDLE_SOURCE}/bundle.json" || fail "发布包里没有 bundle.json"
  HUB_INSTALL_BUNDLE_COMMIT="$(commit_in "${HUB_INSTALL_BUNDLE_SOURCE}/bundle.json")"
  [[ "${HUB_INSTALL_BUNDLE_COMMIT}" =~ ^[0-9a-f]{40,64}$ ]] || fail "发布包没有有效的提交编号"
  BUNDLE="${RUNTIME}/bundles/${BUNDLE_DIR_NAME}-${HUB_INSTALL_BUNDLE_COMMIT}"
  if as_hub test -d "${BUNDLE}"; then
    [ "$(commit_in "${BUNDLE}/bundle.json")" = "${HUB_INSTALL_BUNDLE_COMMIT}" ] || fail "已有发布包目录与提交编号不符：${BUNDLE}"
  else
    # A rename publishes the completed directory atomically; an existing non-empty directory is never overwritten.
    as_hub "${HUB_INSTALL_BUNDLE_SOURCE}/node/bin/node" -e 'require("node:fs").renameSync(process.argv[1],process.argv[2])' "${HUB_INSTALL_BUNDLE_SOURCE}" "${BUNDLE}"
  fi
  as_hub rm -rf "${HUB_INSTALL_UNPACK}"
  HUB_INSTALL_UNPACK=""
  as_hub rm -f "${DOWNLOAD}"
fi
NODE="${BUNDLE}/node/bin/node"
SETUP_HUB="${BUNDLE}/app/bin/circle-hub"
say "发布包目录：${BUNDLE}"
# END bundle staging

if [ "${OS}" = linux ]; then
  say "装载 Hub 的 AppArmor 策略（对这个 Node）"
  if [ "${DRY_RUN}" = 1 ]; then
    say "将执行：${NODE} ${BUNDLE}/app/hub/rules/sandbox/linux.ts | ${SUDO:-} apparmor_parser -r"
  elif command -v apparmor_parser >/dev/null 2>&1; then
    as_hub "${NODE}" "${BUNDLE}/app/hub/rules/sandbox/linux.ts" | ${SUDO} apparmor_parser -r
  else
    say "注意：没有 apparmor_parser，跳过；任务包里的函数在装好 AppArmor 之前不能运行"
  fi
fi

SETTINGS="${DATA}/config/platform.json"
if [ "${DRY_RUN}" = 1 ] || ! as_hub test -f "${SETTINGS}"; then
  say "初始化数据目录和数据库"
  INIT=(init --environment "${ENVIRONMENT}" --port "${HTTP_PORT}" --https-port "${HTTPS_PORT}")
  if [ -n "${HTTPS_HOST}" ]; then INIT+=(--https-host "${HTTPS_HOST}"); fi
  if [ -n "${ALLOWED}" ]; then
    run_as_hub env CIRCLE_HUB_ALLOWED_HOSTS="${ALLOWED}" "${NODE}" "${SETUP_HUB}" "${INIT[@]}"
  else
    hub "${INIT[@]}"
  fi
else
  say "沿用已有的部署设置：${SETTINGS}（这次给的端口和地址不改它）"
fi

if [ "${DRY_RUN}" = 1 ] || ! as_hub "${NODE}" "${SETUP_HUB}" key status >/dev/null 2>&1; then
  hub key init
fi
if [ "${DRY_RUN}" = 1 ] || ! as_hub "${NODE}" "${SETUP_HUB}" tls status >/dev/null 2>&1; then
  hub tls init
fi

COMMIT=""
CURRENT=""
if [ "${DRY_RUN}" != 1 ]; then
  COMMIT="$(commit_in "${BUNDLE}/bundle.json")"
  if as_hub test -f "${DATA}/current/release.json"; then CURRENT="$(commit_in "${DATA}/current/release.json")"; fi
fi
if [ "${DRY_RUN}" = 1 ] || [ -z "${COMMIT}" ] || [ "${COMMIT}" != "${CURRENT}" ]; then
  say "部署并启动服务"
  run_as_hub env ${LIBPQ_BIN:+CIRCLE_HUB_LIBPQ_BIN="${LIBPQ_BIN}"} "${NODE}" "${SETUP_HUB}" deploy --bundle "${BUNDLE}" --node "${NODE}"
else
  say "这一版已经在运行，不重新部署"
fi

# Deploy and recovery use the immutable bundle's Node. Keep the legacy link unchanged until deploy has succeeded.
if [ "${DRY_RUN}" != 1 ]; then
  as_hub ln -sfn "bundles/${BUNDLE_DIR_NAME}-${HUB_INSTALL_BUNDLE_COMMIT}/node" "${RUNTIME}/node"
fi

# Query accounts after deploy has applied the bundle's migrations, including on an upgrade from an older schema.
ensure_administrator

say "安装命令 circle-hub 到 ${WRAPPER_DIR}"
if [ "${DRY_RUN}" != 1 ]; then
  WRAPPER="${WORK}/circle-hub"
  if [ "${OS}" = darwin ]; then
    {
      printf '#!/bin/sh\n# circle-hub, installed by install.sh: the bundled Node and the deployed release.\n'
      if [ -n "${LIBPQ_BIN}" ]; then printf ': "${CIRCLE_HUB_LIBPQ_BIN:=%s}"\nexport CIRCLE_HUB_LIBPQ_BIN\n' "${LIBPQ_BIN}"; fi
      printf 'exec "%s" "%s" "$@"\n' "${NODE}" "${DATA}/current/bin/circle-hub"
    } > "${WRAPPER}"
    mkdir -p "${WRAPPER_DIR}"
    install -m 0755 "${WRAPPER}" "${WRAPPER_DIR}/circle-hub"
  else
    {
      printf '#!/bin/sh\n# circle-hub, installed by install.sh: runs as the circle-hub service account.\n'
      printf 'if [ "$(id -un)" = circle-hub ]; then exec env CIRCLE_HUB_LIBPQ_BIN="%s" "%s" "%s" "$@"; fi\n' "${LIBPQ_BIN}" "${NODE}" "${DATA}/current/bin/circle-hub"
      printf 'exec sudo -u circle-hub -H env CIRCLE_HUB_LIBPQ_BIN="%s" "%s" "%s" "$@"\n' "${LIBPQ_BIN}" "${NODE}" "${DATA}/current/bin/circle-hub"
    } > "${WRAPPER}"
    ${SUDO} install -m 0755 "${WRAPPER}" "${WRAPPER_DIR}/circle-hub"
  fi
fi

HOST_FOR_URL="${HTTPS_HOST:-127.0.0.1}"
QUICKSTART_DEFINITION="${DATA}/current/docs/examples/quickstart-deployment.json"
QUICKSTART_APPLY="${DATA}/quickstart-first-apply.json"
QUICKSTART_PACK_DIR="${DATA}/current/packs/workflow/test-bed"
QUICKSTART_WRITER="${DATA}/current/hub/platform/quickstart-first-apply.ts"
say ""
say "circle-hub 已安装。"
say "  控制台：https://${HOST_FOR_URL}:${HTTPS_PORT}/console/"
say "  本机 HTTP：http://127.0.0.1:${HTTP_PORT}/console/"
say "  内置 HTTPS 证书：首次在浏览器打开和首次在 Circle 连接各确认一次即可（无需手动导入证书、无需重启）；可用 circle-hub tls status 或登录页核对 SHA-256 指纹"
if [ "${HUB_INSTALL_ADMIN_CREATED}" = 1 ]; then
  say "  管理员用户名：${HUB_INSTALL_ADMIN_NAME}；使用设置的密码或上面仅显示一次的初始密码登录。"
fi
if [ "${OS}" = darwin ]; then
  case ":${PATH}:" in *":${WRAPPER_DIR}:"*) ;; *) say "  把 ${WRAPPER_DIR} 加进 PATH 后就能直接用 circle-hub 命令" ;; esac
fi
if [ "${HUB_INSTALL_ADMIN_CREATED}" = 1 ] && as_hub test -f "${QUICKSTART_DEFINITION}" && as_hub test -d "${QUICKSTART_PACK_DIR}" && as_hub test -f "${QUICKSTART_WRITER}"; then
  as_hub "${NODE}" "${QUICKSTART_WRITER}" "${QUICKSTART_DEFINITION}" "${HUB_INSTALL_ADMIN_NAME}" "${QUICKSTART_PACK_DIR}" "${QUICKSTART_APPLY}" \
    || fail "无法生成首次 apply 用的部署定义"
  say "  下一步：circle-hub apply \"${QUICKSTART_APPLY}\""
fi
if [ -z "${HTTPS_HOST}" ]; then
  say "  现在只能在本机访问。要让内网其他电脑访问，重新安装时加 --https-host <这台机器的内网 IP>（已有部署时要先改部署设置，见文档）。"
fi
