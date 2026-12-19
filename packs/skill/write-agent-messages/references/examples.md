# Writing and Verification Examples

The synthetic examples below show how to trace and verify a single sentence against code. Field names and layouts belong to these examples only; live changes follow the owning interface's contract.

## Export accepted, file not generated yet

Suppose a service only registers an export job and returns a request ID. Users can inspect progress on the “导出记录” page, and a model can poll the same job using the original receipt ID under the same authorized account. Here `accepted` means the request was registered.

```json
{"request_id":"example-17","accepted":true}
```

| Surface | Recommended wording or handling |
|---|---|
| English tool description | `Request an export. Keep the returned request_id to check its progress using the same authorized account. A download becomes available when the file is ready.` |
| Programmatic return | Return the registered job state and original `request_id`. Include a download URL only after the file exists and the current account is authorized to download it. |
| User clicked export | `已收到导出申请。可在“导出记录”查看进度。` |
| Downloadable file actually read back | `导出文件已生成，可以下载。` |

Point the download control to the file actually read back. Verify four cases: (1) registering a job never claims the file is ready; (2) when the file is generated but notification delivery failed, the UI still reports file availability accurately; (3) after a lost write response, query the original request per contract before deciding whether to resend; (4) another account querying this ID obeys its own read permissions on both status and attachment. Observe job records, readable files, and delivery logs separately.

When a receipt gives only an aggregate summary (`2 项已保存、1 项因单项上限被拒`), show the user `已保存 2 项。另有 1 项超过单项上限，没有保存。` Counts alone cannot identify which item was rejected; swapping input order must yield the same conclusion. Name a specific item and decide whether to resubmit under original authorization only after obtaining a per-item receipt.

## An empty page vs. an empty query

The example function below receives only a **successfully fetched page with zero matching records** under one identity and filter scope. The caller has already validated the cursor per contract: a nonempty string means another page follows, and `null` marks the final page. Each return string is a complete Chinese opening sentence; production code uses the project's existing pagination types and helpers.

```ts
function emptyPageMessage(firstPage: boolean, next: string | null): string {
  if (next !== null) {
    return '这一页没有匹配记录，还有下一页。';
  }
  return firstPage
    ? '在当前筛选范围内没有找到记录。'
    : '这一页没有匹配记录，已到最后一页。';
}
```

The caller paginates strictly from the raw cursor, while the display layer renders the Chinese text. Test three cases: first-and-last page empty, empty page with a valid next cursor, and earlier results followed by an empty final page. Rephrasing `还有下一页` into `可以继续查看` must leave the program's next request identical. Read failures stay on the error branch and never pass a synthetic empty array into this function.

## Who can fix a refused read

When a user is confirmed authorized to use a shared external system, and that external system rejects the service account's read, tell the user: `外部系统拒绝了这次读取，目前取不到资料。请联系该系统的权限维护者检查读取许可。` Diagnostics for the actual maintainer state the disclosable system, operation, and refused scope; the maintainer inspects current permissions, adjusts them within approved scope, and re-reads the same object with the original account. Report the issue resolved only after the re-read succeeds.

Test the same read under three conditions: (1) the user has not been assigned the system in Hub; (2) the external system rejects the assigned service account; (3) the target is another user's private content. Cases (1) and (2) have different refusing parties and owners. In case (3), return the same neutral result to both the caller and any model acting for it, checking detail links and error metadata as well. None of the three branches may claim `已通知管理员` from text alone.

## When the reader asks for one count

A tool call, an accepted request, and a persisted artifact are three distinct counting units. To count saved files, verify persistence through a request-linked write success record or durable read-back, then deduplicate by verified content identity. Report coverage whenever only partial records were read; when write outcomes are missing, report a verified lower bound or state that the total is still unknown.

Small results can be inspected directly by a model; multi-page joins belong in authorized code that passes the model computed counts, coverage, gaps, and checkable provenance. If replaying one request returns the same acceptance ID, reading that receipt twice counts as one acceptance. Two independent accepted requests with identical input bytes establish two acceptances and one distinct input—not two saved files. If both writes were later rejected, saved count is zero; if one has an attributable persistence receipt, at least one artifact was saved. Matching filenames alone do not prove identical content.
