# packs/system/openkm

The system pack of the document library the manual mirror is produced from (WebDAV with Basic authentication, brief
section 8), read-only, with the planner and projection functions of the manual store (`functions/webdav.ts`, an identical
copy of the manual store's: members are read by their name below the listed folder, never by the listing's links; see the
manual store's README).

| Read | Gives |
| --- | --- |
| `openkm:file:<path>` | one original by its path below the base, kept byte for byte (route `file` answers `bytes`, up to 128 MiB, the owner's size limit of 2026-12-14; the Hub stores an answer up to the limit of its route). Its media type is the one the server declares; when the server declares none or `application/octet-stream`, the extension decides (`.docx`, `.docm`, `.doc`, `.pdf`, `.pptx`, `.ppt`, `.xlsx`, `.xls`, `.md`, `.txt`). An installed format skill pack whose parser takes that media type parses it (`docx-format` for DOCX); other originals are stored and not parsed. With `settings.folders` (directories below the base, for example `["DEV_DOCS", "QA_DOCS"]`) a path outside them is refused before any request |
| `openkm:spec-search:<terms>`, `openkm:qa-search:<terms>`, `openkm:spec-list:configured` | the same listings as `manual:` (below) |

The manuals' `cli` and `app` reads are not offered: the library holds originals, and the manuals are read from the Markdown
mirror (the manual-store pack).

Profile: role `openkm` (the WebDAV root, for OpenKM `/OpenKM/webdav/okm:root`); auth `static_header`: the header
`Authorization` with the vault's credential `authorization`, the full Basic header value (credentials come from the vault,
never from the pack); every route's parameters carry patterns; no write route.

Not published: `api.ts`, this README, `webdav.test.ts`. Test: `node --test packs/system/openkm/webdav.test.ts` (a guarded
WebDAV stub below a base path that answers 401 without the exact header: two DOCX originals served as
`application/octet-stream` are kept byte for byte and typed by their extension, paths outside `folders` send no request,
the spec search lists the configured folder; the copy equals the manual store's).

Needs: none.

## Declared specification folders

`openkm:spec-list:configured` lists the direct members of `settings.spec_folders` (up to 32 directories) as JSON `folders`, `files` (`name`, resource-relative `path`, optional WebDAV `displayname` as `title`), `directories` (`name`, `path`), `unread` and `complete`. It never follows member links or descends into child directories. Unsafe member names are skipped and named in warnings; an unread directory makes the listing incomplete and names the permission/path repair. At least one directory must be declared, so the read has an inventory original; a configured directory with no files is a complete zero selection. No product or QA folders are added. Deployment may bind the setting to `${var:MANUAL_SPEC_FOLDERS}`.

Legacy `spec_folder` joins the same list, once per normalized path; reads warn “旧设置 spec_folder 已并入 spec_folders，下一步资源管理员改用 spec_folders”. Specification searches use that same list and list the members of every directory in it; they select no file (keyword retrieval is retired, owner ruling U19/U20, 2026-10-24).

Specification inventory reads require an explicit `spec_folders` list or the legacy `spec_folder` setting; an undeclared list refuses with the resource-administrator configuration action. An empty directory list refuses before requests, with the action to configure at least one readable directory (which may itself be empty). Only the existing search keeps its legacy `spec` fallback.
