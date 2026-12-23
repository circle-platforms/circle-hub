# h2peer: one side of an HTTP/2 exchange on a test host

`h2peer` sends requests or answers them over HTTP/2 without TLS (h2c, prior knowledge) and prints every frame it sees as one line. Use it instead of writing frames, HPACK or a server by hand: in one compile more than half of the failed cases failed on a hand-written script. The answering side also speaks HTTP/1.1, so one server fits a device that forwards either.

Put it on a host with a step whose `file` names it, then run it with ordinary commands. It needs Python 3 and nothing else.

```json
{"object": "<host>", "method": "<shell method>", "args": [], "keywords": {}, "file": {"path": "/tmp/c12_h2.py", "tool": "h2peer"}}
```

## Running it

- Answering side, always in the background, ends by itself after `--run` seconds:
  `nohup python3 /tmp/c12_h2.py serve 18612 --run 300 >/tmp/c12_srv.log 2>&1 </dev/null & sleep 1`
  Read `/tmp/c12_srv.log` in a later step. It starts with `READY PORT=18612`; whenever things go quiet a fresh `SUM` block is written, so the last `SUM` lines are current. Stop it in cleanup with `pkill -f c12_h2.py`.
- Requesting side in the foreground, when only its result matters: `timeout 25 python3 /tmp/c12_h2.py request 192.0.2.70 80 --wait 15` with `keywords.timeout` 30.
- Requesting side in the background, when the device is to be queried while the connection stands: `nohup python3 /tmp/c12_h2.py request 192.0.2.70 80 --hold 40 >/tmp/c12_cli.log 2>&1 </dev/null & sleep 3`, then the device query, then a wait of more than the rest of `--hold`, then `cat /tmp/c12_cli.log`. `--hold` keeps the connections without an open stream. Where what the device shows depends on open streams, keep one open as well: `--open` here, or `--delay` on the answering side. The `SUM` lines come only when the hold is over.

## What to ask for

| Wanted | Options |
|---|---|
| Several requests at once on one connection | `request --streams 90` |
| The same on several connections | `--connections 2` (thousands are possible; `--connect-rate` is per 0.1 s; 20000 from one source address take up to 40 s, in the background) |
| Requests one after the other on one connection | `--repeat 2 --repeat-interval 3`; also to send again after a setting was changed on the device |
| Streams that stay open (no END_STREAM), and end later | `--open`, `--end-after 10` |
| Streams that stay half closed | answering side with `--delay 20` or `--no-response` |
| A request or response header block of a given size | `--pad 15360`: fields that take exactly that many bytes of a dynamic table (name, value and 32 for each); `--no-index` sends them without adding them to the table |
| Own SETTINGS values | `--settings HEADER_TABLE_SIZE=4094,INITIAL_WINDOW_SIZE=65535` (also `MAX_CONCURRENT_STREAMS`, `MAX_FRAME_SIZE`, `MAX_HEADER_LIST_SIZE`, `ENABLE_PUSH`) |
| A dynamic table size update in the header block | `request --table-size-update 61440` |
| A body, in parts over time | `--body 17000`, `--chunks 3 --chunk-interval 1` |
| gRPC messages | `--grpc-message hello` (repeat it for a stream of messages) with `--header content-type=application/grpc --header te=trailers` |
| Trailers of the answer | `serve --trailer grpc-status=0`, `--trailer-pad 1024`; without END_STREAM `--trailers-open`; DATA after them `--data-after-trailers 100` |
| Trailers of the request | `request --trailer x-end=1` |
| Every message sent back as it comes | `serve --echo` |
| No `:authority` | `--no-authority`; by default it is the address, `--authority` sets another |
| A source address, IPv6 | `--bind`, `serve --listen ::` |

## Lines to assert on

Connections are `C1`, `C2` … on the requesting side and `P1`, `P2` … on the answering side; `S1`, `S3` … are the streams. Frames are printed for the first 5 streams of a connection (`--show`) and the first 20 connections, or for all with `--verbose`; the `SUM` lines count all of them. `--wait` begins with the last connection.

- `C1 RX SETTINGS INITIAL_WINDOW_SIZE=16384`: one line for each parameter the other end sent. On a server behind the device this is what the device announced on its own connection.
- `C1 S1 RX HEADERS STATUS=200 END_STREAM=0 FIELDS=5 BYTES=57 LIST_BYTES=312`, `RX TRAILERS …`, `RX DATA BYTES=5 TOTAL=5 END_STREAM=1`
- `C1 S3 RX RST_STREAM CODE=7 REFUSED_STREAM`, `C1 RX GOAWAY LAST=1 CODE=9 COMPRESSION_ERROR`, `C1 S1 RX WINDOW_UPDATE +16384`, `C1 CLOSED BY=PEER` (`PEER_ECONNRESET` for a reset), `C1 CONNECT FAILED ECONNREFUSED`
- Requesting side: `SUM STREAMS=90;`, `SUM RESPONSES=90;`, `SUM STATUS_200=90;`, `SUM COMPLETED=90;`, `SUM NO_ANSWER=0;`, `SUM RESET=0;`, `SUM RESET_REFUSED_STREAM=10;`, `SUM GOAWAY=0;`, `SUM CLOSED_BY_PEER=0;`, `SUM STREAMS_WITH_WINDOW_UPDATE=3;`, `SUM INITIAL_WINDOW_SIZE_SEEN=1;`, and at the end `SUM END`
- Answering side: `SUM CONNECTIONS`, `SUM H2_CONNECTIONS`, `SUM H1_CONNECTIONS`, `SUM EMPTY_CONNECTIONS` (health checks that send nothing), `SUM REQUESTS=90;`, `SUM REQUESTS_COMPLETE`, `SUM PEAK_STREAMS=90;` (most streams at once on one connection), `SUM DATA_BYTES`, `SUM CLOSED_BY_PEER`. It leaves a connection open unless an HTTP/1.1 request says `Connection: close`
- Either side, only when there were any: `SUM UNREADABLE_INPUT` and `SUM UNREADABLE_HEADERS` (what came is no valid HTTP/2 or HTTP/1.1), `SUM CONNECT_FAILED`, `SUM PUSHED`

Every `SUM` line but the last ends with a semicolon: assert `SUM RESPONSES=9;`, which is not found in `SUM RESPONSES=90;`. None of these lines appears in the echo of the command.
