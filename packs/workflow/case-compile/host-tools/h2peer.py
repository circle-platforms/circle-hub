"""h2peer: one side of an HTTP/2 (h2c, prior knowledge) exchange on a test host, with every frame it sees written as a line of text.

  python3 h2peer.py request HOST PORT [options]     open connections and streams, print what comes back, end with a SUM block
  python3 h2peer.py serve PORT [options]            answer HTTP/2 and HTTP/1.1 requests, print what arrives; the log always ends with a SUM block

Standard library only. The options are described by --help; h2peer.md says which lines to expect.
"""
import argparse, collections, errno, heapq, os, selectors, signal, socket, struct, sys, time

PREFACE = b'PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n'
DATA, HEADERS, PRIORITY, RST_STREAM, SETTINGS, PUSH_PROMISE, PING, GOAWAY, WINDOW_UPDATE, CONTINUATION = range(10)
SETTING_NAMES = {1: 'HEADER_TABLE_SIZE', 2: 'ENABLE_PUSH', 3: 'MAX_CONCURRENT_STREAMS', 4: 'INITIAL_WINDOW_SIZE', 5: 'MAX_FRAME_SIZE', 6: 'MAX_HEADER_LIST_SIZE'}
SETTING_IDS = {v: k for k, v in SETTING_NAMES.items()}
ERRORS = ['NO_ERROR', 'PROTOCOL_ERROR', 'INTERNAL_ERROR', 'FLOW_CONTROL_ERROR', 'SETTINGS_TIMEOUT', 'STREAM_CLOSED', 'FRAME_SIZE_ERROR',
          'REFUSED_STREAM', 'CANCEL', 'COMPRESSION_ERROR', 'CONNECT_ERROR', 'ENHANCE_YOUR_CALM', 'INADEQUATE_SECURITY', 'HTTP_1_1_REQUIRED']
STATIC = [tuple(x.split('|')) for x in (
    ':authority|;:method|GET;:method|POST;:path|/;:path|/index.html;:scheme|http;:scheme|https;:status|200;:status|204;:status|206;:status|304;:status|400;'
    ':status|404;:status|500;accept-charset|;accept-encoding|gzip, deflate;accept-language|;accept-ranges|;accept|;access-control-allow-origin|;age|;allow|;'
    'authorization|;cache-control|;content-disposition|;content-encoding|;content-language|;content-length|;content-location|;content-range|;content-type|;'
    'cookie|;date|;etag|;expect|;expires|;from|;host|;if-match|;if-modified-since|;if-none-match|;if-range|;if-unmodified-since|;last-modified|;link|;location|;'
    'max-forwards|;proxy-authenticate|;proxy-authorization|;range|;referer|;refresh|;retry-after|;server|;set-cookie|;strict-transport-security|;'
    'transfer-encoding|;user-agent|;vary|;via|;www-authenticate|').split(';')]
# The Huffman code of RFC 7541 is canonical: the length of each symbol gives the code. 256 is the end of string.
HUFFMAN_LENGTHS = [
    13, 23, 28, 28, 28, 28, 28, 28, 28, 24, 30, 28, 28, 30, 28, 28, 28, 28, 28, 28, 28, 28, 30, 28, 28, 28, 28, 28, 28, 28, 28, 28,
    6, 10, 10, 12, 13, 6, 8, 11, 10, 10, 8, 11, 8, 6, 6, 6, 5, 5, 5, 6, 6, 6, 6, 6, 6, 6, 7, 8, 15, 6, 12, 10,
    13, 6, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 8, 7, 8, 13, 19, 13, 14, 6,
    15, 5, 6, 5, 6, 5, 6, 6, 6, 5, 7, 7, 6, 6, 6, 5, 6, 7, 6, 5, 5, 6, 7, 7, 7, 7, 7, 15, 11, 14, 13, 28,
    20, 22, 20, 20, 22, 22, 22, 23, 22, 23, 23, 23, 23, 23, 24, 23, 24, 24, 22, 23, 24, 23, 23, 23, 23, 21, 22, 23, 22, 23, 23, 24,
    22, 21, 20, 22, 22, 23, 23, 21, 23, 22, 22, 24, 21, 22, 23, 23, 21, 21, 22, 21, 23, 22, 23, 23, 20, 22, 22, 22, 23, 22, 22, 23,
    26, 26, 20, 19, 22, 23, 22, 25, 26, 26, 26, 27, 27, 26, 24, 25, 19, 21, 26, 27, 27, 26, 27, 24, 21, 21, 26, 26, 28, 27, 27, 27,
    20, 24, 20, 21, 22, 21, 21, 23, 22, 22, 25, 25, 24, 24, 26, 23, 26, 27, 26, 26, 27, 27, 27, 27, 27, 28, 27, 27, 27, 27, 27, 26, 30]


def huffman_codes():
    code, last, out = 0, 0, {}
    for length, symbol in sorted((n, s) for s, n in enumerate(HUFFMAN_LENGTHS)):
        code <<= length - last
        out[(length, code)] = symbol
        code, last = code + 1, length
    return out


HUFFMAN = huffman_codes()


def huffman_decode(data):
    out, code, length = bytearray(), 0, 0
    for byte in data:
        for bit in range(7, -1, -1):
            code, length = code << 1 | byte >> bit & 1, length + 1
            symbol = HUFFMAN.get((length, code))
            if symbol is not None:
                if symbol == 256:
                    raise ValueError('end of string inside a Huffman string')
                out.append(symbol)
                code = length = 0
    if length > 7 or code != (1 << length) - 1:
        raise ValueError('bad Huffman padding')
    return bytes(out)


class HeaderReader:
    """The receiving side of HPACK: the dynamic table this end keeps for its peer."""

    def __init__(self, limit=4096):
        self.table, self.size, self.limit, self.allowed = collections.deque(), 0, limit, limit

    def evict(self):
        while self.size > self.limit:
            name, value = self.table.pop()
            self.size -= len(name) + len(value) + 32

    def entry(self, index):
        if 1 <= index <= 61:
            return tuple(x.encode() for x in STATIC[index - 1])
        if 61 < index <= 61 + len(self.table):
            return self.table[index - 62]
        raise ValueError('index %d is in no table' % index)

    @staticmethod
    def number(data, at, bits):
        mask = (1 << bits) - 1
        value, at = data[at] & mask, at + 1
        if value == mask:
            shift = 0
            while True:
                byte, at = data[at], at + 1
                value += (byte & 127) << shift
                shift += 7
                if byte < 128:
                    break
        return value, at

    def text(self, data, at):
        coded = data[at] & 128
        length, at = self.number(data, at, 7)
        raw = data[at:at + length]
        if len(raw) != length:
            raise ValueError('a string is cut short')
        return (huffman_decode(raw) if coded else bytes(raw)), at + length

    def read(self, data):
        fields, at = [], 0
        while at < len(data):
            first = data[at]
            if first & 128:
                index, at = self.number(data, at, 7)
                fields.append(self.entry(index))
            elif first & 224 == 32:
                self.limit, at = self.number(data, at, 5)
                if self.limit > self.allowed:
                    raise ValueError('table size %d is over the %d allowed' % (self.limit, self.allowed))
                self.evict()
            else:
                keep = first & 192 == 64
                index, at = self.number(data, at, 6 if keep else 4)
                if index:
                    name = self.entry(index)[0]
                else:
                    name, at = self.text(data, at)
                value, at = self.text(data, at)
                fields.append((name, value))
                if keep:
                    self.table.appendleft((name, value))
                    self.size += len(name) + len(value) + 32
                    self.evict()
        return fields


def number(value, bits, first=0):
    mask = (1 << bits) - 1
    if value < mask:
        return bytes([first | value])
    out, value = bytearray([first | mask]), value - mask
    while value > 127:
        out.append(value & 127 | 128)
        value >>= 7
    out.append(value)
    return bytes(out)


def field(name, value, keep=False):
    """One header field, both parts as plain strings; keep asks the receiver to add it to its dynamic table."""
    name, value = name.encode('latin-1'), value.encode('latin-1')
    return (b'\x40' if keep else b'\x00') + number(len(name), 7) + name + number(len(value), 7) + value


def padding(total, each=1000):
    """Fields that take exactly `total` bytes of a dynamic table (name, value and 32 for each)."""
    fields, left, n = [], total, 0
    while left > 0:
        name = 'x-pad-%03d' % n
        cost = len(name) + 32
        size = min(left, each + cost)
        if 0 < left - size < cost + 1:
            size = left if left <= each + 2 * cost else left - cost - 1
        fields.append((name, 'p' * max(0, size - cost)))
        left, n = left - size, n + 1
    return fields


def pairs(values):
    out = []
    for value in values or []:
        name, sep, rest = value.partition('=')
        if not sep or not name:
            raise SystemExit('h2peer: %r is not name=value' % value)
        out.append((name.lower(), rest))
    return out


def settings_of(text):
    out = []
    for part in filter(None, (text or '').split(',')):
        name, _, value = part.partition('=')
        name = name.strip().upper().replace('SETTINGS_', '')
        if not value.strip().isdigit() or not (name.isdigit() or name in SETTING_IDS):
            raise SystemExit('h2peer: --settings takes NAME=number, with NAME one of %s or a number; got %r' % (', '.join(SETTING_IDS), part))
        out.append((int(name) if name.isdigit() else SETTING_IDS[name], int(value)))
    return out


def length_of(text, base=10):
    size = int(text, base)
    if size < 0:
        raise ValueError('a length below zero')
    return size


def grpc(messages):
    return [b'\x00' + struct.pack('>I', len(m.encode())) + m.encode() for m in messages or []]


def error_name(code):
    return ERRORS[code] if code < len(ERRORS) else 'CODE_%d' % code


def list_bytes(fields):
    return sum(len(k) + len(v) + 32 for k, v in fields)


def printable(value, limit=80):
    text = value.decode('latin-1')
    text = ''.join(c if 32 <= ord(c) < 127 else '\\x%02x' % ord(c) for c in text)
    return text if len(text) <= limit else '%s... LEN=%d' % (text[:limit], len(value))


class Stream:
    def __init__(self, ident, window):
        self.id, self.window = ident, window
        self.queue = collections.deque()  # of (payload, end)
        self.sent_end = self.got_end = self.reset = self.answered = False
        self.status = None
        self.received = self.updates = 0
        self.waiting = []  # what an echo has to send once the answer has begun
        self.got_headers = self.head = False

    def active(self):
        return not self.reset and not (self.sent_end and self.got_end)


class Peer:
    """One connection, either side."""

    def __init__(self, loop, sock, name, settings, opts):
        self.loop, self.sock, self.name, self.opts = loop, sock, name, opts
        self.inbuf, self.outbuf = bytearray(), bytearray()
        self.closed = self.ready = self.leaving = self.parted = False
        self.quiet = int(name[1:]) > 20 and not opts.verbose
        self.reader = HeaderReader()
        self.own_settings = settings
        table = [v for k, v in settings if k == 1]
        if table:
            # The other end keeps to 4096 until it has read this, and then says so with a size update in a header block.
            self.reader.allowed = max(4096, table[-1])
        self.table, self.table_due = 4096, None  # how much of the other end's table this end counts on, and the size update it still has to send
        self.streams, self.live, self.blocked, self.peak = {}, {}, {}, 0
        self.window, self.initial, self.max_frame = 65535, 65535, 16384
        self.block = None
        self.settings_frames, self.settings_seen = 0, collections.Counter()

    # --- writing
    def say(self, text, stream=None):
        if self.quiet or stream is not None and stream.id and not self.opts.verbose and (stream.id + 1) // 2 > self.opts.show:
            self.loop.dirty = True  # not shown, but counted: the SUM block is written again
            return
        self.loop.say('%s %s%s' % (self.name, 'S%d ' % stream.id if stream is not None else '', text))

    def frame(self, kind, flags, stream, payload=b''):
        self.outbuf += struct.pack('>I', len(payload))[1:] + bytes([kind, flags]) + struct.pack('>I', stream) + payload

    def start(self, client):
        if client:
            self.outbuf += PREFACE
        self.frame(SETTINGS, 0, 0, b''.join(struct.pack('>HI', k, v) for k, v in self.own_settings))
        self.ready = True

    def headers(self, stream, block, end):
        if self.table_due is not None:
            block, self.table_due = number(self.table_due, 5, 32) + block, None
        parts = [block[i:i + self.max_frame] for i in range(0, len(block), self.max_frame)] or [b'']
        for n, part in enumerate(parts):
            flags = (4 if n == len(parts) - 1 else 0) | (1 if end and n == 0 else 0)
            self.frame(HEADERS if n == 0 else CONTINUATION, flags, stream.id, part)
        if end:
            stream.sent_end = True
        return len(block)

    def send(self, stream, payload, end):
        stream.queue.append((payload, end))
        self.pump(stream)

    def pump(self, stream):
        while stream.queue and not stream.reset:
            payload, end = stream.queue[0]
            if callable(payload):
                stream.queue.popleft()
                payload()
                continue
            room = min(self.window, stream.window, self.max_frame)
            if payload and room <= 0:
                self.blocked[stream.id] = stream
                return
            part, rest = payload[:room], payload[room:]
            if rest:
                stream.queue[0] = (rest, end)
            else:
                stream.queue.popleft()
            self.window -= len(part)
            stream.window -= len(part)
            self.frame(DATA, 1 if end and not rest else 0, stream.id, part)
            if end and not rest:
                stream.sent_end = True

    def pump_all(self):
        blocked, self.blocked = self.blocked, {}
        for stream in blocked.values():
            self.pump(stream)

    # --- reading
    def feed(self):
        while not self.closed and len(self.inbuf) >= 9:
            length = int.from_bytes(self.inbuf[:3], 'big')
            if len(self.inbuf) < 9 + length:
                return
            kind, flags = self.inbuf[3], self.inbuf[4]
            ident = int.from_bytes(self.inbuf[5:9], 'big') & 0x7fffffff
            payload = bytes(self.inbuf[9:9 + length])
            del self.inbuf[:9 + length]
            self.on_frame(kind, flags, ident, payload)

    def stream(self, ident):
        return self.streams.get(ident) or Stream(ident, self.initial)

    def on_frame(self, kind, flags, ident, payload):
        stream = self.stream(ident)
        if kind == SETTINGS:
            if flags & 1:
                return
            self.settings_frames += 1
            for at in range(0, len(payload) - 5, 6):
                key, value = struct.unpack('>HI', payload[at:at + 6])
                name = SETTING_NAMES.get(key, 'ID_%d' % key)
                self.settings_seen[name] += 1
                self.say('RX SETTINGS %s=%d' % (name, value))
                if key == 1 and value < self.table:
                    self.table = self.table_due = value  # the next header block has to say so first (RFC 7541, 4.2)
                elif key == 4:
                    for other in self.streams.values():
                        other.window += value - self.initial
                    self.initial = value
                elif key == 5:
                    self.max_frame = value
            if not payload:
                self.say('RX SETTINGS EMPTY')
            if not self.opts.no_settings_ack:
                self.frame(SETTINGS, 1, 0)
            self.pump_all()
        elif kind == PING:
            if not flags & 1:
                self.frame(PING, 1, 0, payload)
        elif kind == WINDOW_UPDATE:
            step = int.from_bytes(payload[:4], 'big') & 0x7fffffff
            self.say('RX WINDOW_UPDATE +%d' % step, stream)
            if ident == 0:
                self.window += step
                self.pump_all()
            elif ident in self.streams:
                stream.window += step
                stream.updates += 1
                self.pump(stream)
        elif kind == RST_STREAM:
            code = int.from_bytes(payload[:4], 'big')
            self.say('RX RST_STREAM CODE=%d %s' % (code, error_name(code)), stream)
            self.loop.count['RESET'] += 1
            self.loop.count['RESET_' + error_name(code)] += 1
            stream.reset = True
            self.on_done(stream)
        elif kind == GOAWAY:
            last, code = struct.unpack('>II', payload[:8])
            self.say('RX GOAWAY LAST=%d CODE=%d %s%s' % (last & 0x7fffffff, code, error_name(code), ' TEXT=' + printable(payload[8:]) if payload[8:] else ''))
            self.loop.count['GOAWAY'] += 1
            self.loop.count['GOAWAY_' + error_name(code)] += 1
        elif kind in (HEADERS, PUSH_PROMISE, CONTINUATION):
            if kind != CONTINUATION:
                if flags & 8:
                    payload = payload[1:len(payload) - payload[0]]
                promised = None
                if kind == PUSH_PROMISE:
                    promised, payload = int.from_bytes(payload[:4], 'big') & 0x7fffffff, payload[4:]
                elif flags & 32:
                    payload = payload[5:]
                self.block = [bytearray(), kind == HEADERS and flags & 1, promised]
            if self.block is None:
                return
            self.block[0] += payload
            if flags & 4:
                (raw, end, promised), self.block = self.block, None
                try:
                    fields = self.reader.read(bytes(raw))
                except (ValueError, IndexError) as problem:
                    self.say('RX HEADERS UNREADABLE %s' % problem, stream)
                    self.loop.count['UNREADABLE_HEADERS'] += 1
                    self.frame(GOAWAY, 0, 0, struct.pack('>II', ident, 9))
                    return
                if promised is not None:
                    self.loop.count['PUSHED'] += 1
                    self.say('RX PUSH_PROMISE STREAM=%d FIELDS=%d BYTES=%d' % (promised, len(fields), len(raw)), stream)
                    return
                self.on_headers(stream, fields, bool(end), len(raw))
        elif kind == DATA:
            size = len(payload)
            if flags & 8:
                payload = payload[1:len(payload) - payload[0]]
            stream.received += len(payload)
            self.loop.count['DATA_BYTES'] += len(payload)
            if size and not self.opts.no_window_update:
                self.frame(WINDOW_UPDATE, 0, 0, struct.pack('>I', size))
                if not flags & 1 and ident in self.streams:
                    self.frame(WINDOW_UPDATE, 0, ident, struct.pack('>I', size))
            shown = ' TEXT=' + printable(payload, 60) if payload and len(payload) <= 200 else ''
            self.say('RX DATA BYTES=%d TOTAL=%d END_STREAM=%d%s' % (len(payload), stream.received, flags & 1, shown), stream)
            self.on_data(stream, payload, bool(flags & 1))

    def show_fields(self, stream, fields, word):
        pads = [v for k, v in fields if k.startswith(b'x-pad-')]
        for name, value in [(k, v) for k, v in fields if not k.startswith((b':', b'x-pad-'))][:20]:
            self.say('RX %s %s: %s' % (word, printable(name), printable(value)), stream)
        if pads:
            self.say('RX %s x-pad: FIELDS=%d VALUE_BYTES=%d' % (word, len(pads), sum(map(len, pads))), stream)

    def close(self, by):
        if self.closed:
            return
        self.closed = True
        self.loop.count['CLOSED_BY_PEER'] += by.startswith('PEER')
        self.say('CLOSED BY=%s' % by)
        self.loop.drop(self)
        self.on_close()

    def refuse(self):
        """The other end sent something that cannot be read: say so to it and leave."""
        self.frame(GOAWAY, 0, 0, struct.pack('>II', 0, 1))
        self.leaving = True

    def on_close(self):
        pass

    def on_done(self, stream):
        pass


class Loop:
    def __init__(self, opts):
        self.opts, self.selector, self.timers, self.ticket = opts, selectors.DefaultSelector(), [], 0
        self.count, self.stop, self.dirty = collections.Counter(), False, False

    def say(self, text):
        self.dirty = True
        try:
            sys.stdout.write(text + '\n')
            sys.stdout.flush()
        except BrokenPipeError:
            os._exit(0)

    def after(self, seconds, action):
        self.ticket += 1
        heapq.heappush(self.timers, (time.monotonic() + seconds, self.ticket, action))

    def watch(self, peer):
        events = selectors.EVENT_READ | (selectors.EVENT_WRITE if peer.outbuf or not peer.ready else 0)
        try:
            self.selector.modify(peer.sock, events, peer)
        except KeyError:
            self.selector.register(peer.sock, events, peer)

    def drop(self, peer):
        try:
            self.selector.unregister(peer.sock)
        except (KeyError, ValueError):
            pass
        peer.sock.close()

    def turn(self, limit=0.5):
        now = time.monotonic()
        while self.timers and self.timers[0][0] <= now:
            heapq.heappop(self.timers)[2]()
            now = time.monotonic()
        wait = min(limit, max(0, self.timers[0][0] - now)) if self.timers else limit
        for key, mask in self.selector.select(wait):
            peer = key.data
            if callable(peer):
                peer()
                continue
            if (mask & selectors.EVENT_WRITE or not peer.ready) and not peer.closed:
                self.flush(peer)
            if mask & selectors.EVENT_READ and not peer.closed:
                try:
                    data = peer.sock.recv(262144)
                except (BlockingIOError, InterruptedError):
                    continue
                except OSError as problem:
                    peer.close('PEER_%s' % errno.errorcode.get(problem.errno, 'ERROR'))
                    continue
                if not data:
                    peer.close('H2PEER' if peer.parted else 'PEER')
                    continue
                peer.inbuf += data
                self.take(peer)
            if not peer.closed:
                self.flush(peer)

    def take(self, peer):
        if peer.leaving:
            peer.inbuf.clear()  # the last word is said
            return
        try:
            peer.arrived()
        except (ValueError, IndexError, struct.error) as problem:
            self.count['UNREADABLE_INPUT'] += 1
            peer.say('RX UNREADABLE %s' % problem)
            peer.refuse()

    def drain(self, peer):
        """The connection is gone for writing: what the other end said before, a GOAWAY for one, is still there to read."""
        try:
            for data in iter(lambda: peer.sock.recv(262144), b''):
                peer.inbuf += data
        except OSError:
            pass
        peer.outbuf.clear()
        self.take(peer)

    def flush(self, peer):
        if peer.closed:
            return
        if not peer.ready:
            problem = peer.sock.getsockopt(socket.SOL_SOCKET, socket.SO_ERROR)
            if problem:
                name = str(errno.errorcode.get(problem, problem))
                self.count['CONNECT_FAILED'] += 1
                self.count['CONNECT_FAILED_' + name] += 1
                peer.say('CONNECT FAILED %s' % name)
                peer.closed = True
                self.drop(peer)
                peer.on_close()
                return
            peer.connected()
        while peer.outbuf:
            try:
                sent = peer.sock.send(peer.outbuf[:262144])
            except (BlockingIOError, InterruptedError):
                break
            except OSError as problem:
                self.drain(peer)
                peer.close('PEER_%s' % errno.errorcode.get(problem.errno, 'ERROR'))
                return
            del peer.outbuf[:sent]
        if peer.leaving and not peer.outbuf and not peer.parted:
            # Closed with unread bytes the kernel sends a reset, and the other end may drop the answer for it: end the sending side only, and read on until the other end closes.
            peer.parted = True
            try:
                peer.sock.shutdown(socket.SHUT_WR)
            except OSError:
                pass
            self.after(5, lambda: peer.close('H2PEER'))
        self.watch(peer)

    def summary(self, rows):
        for name, value in rows:
            self.say('SUM %s=%s;' % (name, value))
        for name in sorted(k for k, v in self.count.items() if v and k.startswith(('RESET_', 'GOAWAY_', 'UNREADABLE_', 'PUSHED', 'CONNECT_FAILED', 'ACCEPT_FAILED'))):
            self.say('SUM %s=%d;' % (name, self.count[name]))
        self.say('SUM END')
        self.dirty = False


def body_parts(opts):
    parts = grpc(opts.grpc_message)
    if opts.body:
        size = max(1, -(-opts.body // max(1, opts.chunks)))
        parts += [b'b' * min(size, opts.body - at) for at in range(0, opts.body, size)]
    return parts


# --- the requesting side
class Client(Peer):
    def __init__(self, loop, sock, name, opts):
        super().__init__(loop, sock, name, settings_of(opts.settings), opts)
        self.next_id, self.rounds = 1, 0

    def connected(self):
        self.start(True)
        self.loop.count['CONNECTED'] += 1
        self.say('CONNECTED FROM=%s PORT=%d' % self.sock.getsockname()[:2])
        self.round()
        if self.opts.repeat > 1:
            for n in range(1, self.opts.repeat):
                self.loop.after(n * self.opts.repeat_interval, self.round)

    def round(self):
        if self.closed:
            return
        self.rounds += 1
        for _ in range(self.opts.streams):
            self.request()
        self.loop.flush(self)

    def request(self):
        opts, stream = self.opts, Stream(self.next_id, self.initial)
        self.next_id += 2
        self.streams[stream.id] = stream
        self.loop.count['STREAMS'] += 1
        extra = padding(opts.pad, opts.pad_each) if opts.pad else []
        parts, trailers = body_parts(opts), pairs(opts.trailer)
        fields = [(':method', opts.method or ('POST' if parts or trailers or opts.open else 'GET')), (':path', opts.path), (':scheme', 'http')]
        if not opts.no_authority:
            fields.append((':authority', opts.authority or ('[%s]' % opts.host.split('%')[0] if ':' in opts.host else opts.host)))
        fields += pairs(opts.header)
        block = b'' if opts.table_size_update is None else number(opts.table_size_update, 5, 32)
        block += b''.join(field(k, v) for k, v in fields) + b''.join(field(k, v, not opts.no_index) for k, v in extra)
        end = not parts and not trailers and not opts.open
        size = self.headers(stream, block, end)
        self.say('TX HEADERS BYTES=%d END_STREAM=%d' % (size, end), stream)
        finish = not opts.open
        for n, part in enumerate(parts):
            last = n == len(parts) - 1 and finish and not trailers
            self.loop.after(n * opts.chunk_interval, lambda part=part, last=last: self.later(stream, part, last)) if n else self.send(stream, part, last)
        if trailers:
            block = b''.join(field(k, v) for k, v in trailers)
            tail = lambda: (stream.queue.append((lambda: self.headers(stream, block, finish), False)), self.pump(stream), self.loop.flush(self))
            self.loop.after(max(0, len(parts) - 1) * opts.chunk_interval, tail)
        if opts.open and opts.end_after:
            self.loop.after(opts.end_after, lambda: self.later(stream, b'', True))

    def later(self, stream, part, last):
        if not self.closed and not stream.reset:
            self.send(stream, part, last)
            self.loop.flush(self)

    def arrived(self):
        self.feed()

    def on_headers(self, stream, fields, end, size):
        named = dict(fields)
        if stream.id not in self.streams:
            self.say('RX PUSHED HEADERS STATUS=%s END_STREAM=%d' % (named.get(b':status', b'?').decode('latin-1'), end), stream)
            return
        if stream.status is None or named.get(b':status', b'').startswith(b'1'):
            status = named.get(b':status', b'?').decode('latin-1')
            self.say('RX HEADERS STATUS=%s END_STREAM=%d FIELDS=%d BYTES=%d LIST_BYTES=%d' % (status, end, len(fields), size, list_bytes(fields)), stream)
            self.show_fields(stream, fields, 'HEADER')
            if not status.startswith('1'):
                stream.status = status
                self.loop.count['RESPONSES'] += 1
                self.loop.count['STATUS_' + status] += 1
        else:
            self.say('RX TRAILERS END_STREAM=%d FIELDS=%d BYTES=%d LIST_BYTES=%d' % (end, len(fields), size, list_bytes(fields)), stream)
            self.show_fields(stream, fields, 'TRAILER')
            self.loop.count['TRAILERS'] += 1
        if end:
            stream.got_end = True
            self.on_done(stream)

    def on_data(self, stream, payload, end):
        if end and stream.id in self.streams:
            stream.got_end = True
            self.on_done(stream)

    def on_done(self, stream):
        if stream.got_end and not stream.reset and not stream.answered:
            stream.answered = True
            self.loop.count['COMPLETED'] += 1


def request(opts):
    loop, clients, found = Loop(opts), [], []
    family = socket.AF_INET6 if ':' in opts.host else socket.AF_INET
    raise_limit(opts.connections)

    def connect(n):
        client = Client(loop, None, 'C%d' % n, opts)
        clients.append(client)
        try:
            if not found:
                found.append(socket.getaddrinfo(opts.host, opts.port, family, socket.SOCK_STREAM)[0][4])
            client.sock = socket.socket(family, socket.SOCK_STREAM)
            client.sock.setblocking(False)
            client.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            if opts.bind:
                client.sock.bind((opts.bind, 0))
            code = client.sock.connect_ex(found[0])
            problem = errno.errorcode.get(code, code) if code not in (0, errno.EINPROGRESS) else None
        except OSError as error:
            problem = errno.errorcode.get(error.errno, error)
        if problem is not None:
            loop.count['CONNECT_FAILED'] += 1
            loop.count['CONNECT_FAILED_' + (problem if isinstance(problem, str) else 'NAME')] += 1
            client.say('CONNECT FAILED %s' % problem)
            client.closed = True
            if client.sock:
                client.sock.close()
            return
        loop.watch(client)

    started, begin = [0], [0]

    def more():
        for _ in range(min(opts.connect_rate, opts.connections - started[0])):
            started[0] += 1
            connect(started[0])
        begin[0] = time.monotonic()  # the answers are waited for from the last connection on
        if started[0] < opts.connections:
            loop.after(0.1, more)

    if opts.connections > 20:
        opts.show = 0
    more()
    last_round = (opts.repeat - 1) * opts.repeat_interval
    sends = max(0, len(body_parts(opts)) - 1) * opts.chunk_interval

    def settled():
        if started[0] < opts.connections or time.monotonic() - begin[0] < last_round + sends:
            return False
        return all(c.closed or (c.ready and all(s.reset or s.got_end for s in c.streams.values())) for c in clients)

    stop = []
    signal.signal(signal.SIGTERM, lambda *_: stop.append(1))
    looked = 0
    while not stop and (started[0] < opts.connections or time.monotonic() - begin[0] < opts.wait):
        loop.turn(0.1)
        if len(clients) < 100 or time.monotonic() - looked > 0.2:
            looked = time.monotonic()
            if settled():
                break
    if opts.hold:
        loop.say('HOLD SECONDS=%g OPEN_CONNECTIONS=%d' % (opts.hold, sum(not c.closed for c in clients)))
        until = time.monotonic() + opts.hold
        while not stop and time.monotonic() < until:
            loop.turn(0.2)
    count = loop.count
    streams = [s for c in clients for s in c.streams.values()]
    loop.summary([
        ('CONNECTIONS', len(clients)), ('CONNECTED', count['CONNECTED']), ('OPEN_CONNECTIONS', sum(not c.closed for c in clients)), ('CLOSED_BY_PEER', count['CLOSED_BY_PEER']), ('STREAMS', len(streams)),
        ('RESPONSES', count['RESPONSES']), ('STATUS_200', count['STATUS_200']), ('COMPLETED', count['COMPLETED']), ('TRAILERS', count['TRAILERS']),
        ('NO_ANSWER', sum(s.status is None and not s.reset for s in streams)), ('RESET', count['RESET']), ('GOAWAY', count['GOAWAY']), ('DATA_BYTES', count['DATA_BYTES']),
        ('STREAMS_WITH_WINDOW_UPDATE', sum(s.updates > 0 for s in streams)), ('SETTINGS_FRAMES', max([c.settings_frames for c in clients] or [0])),
        ('INITIAL_WINDOW_SIZE_SEEN', max([c.settings_seen['INITIAL_WINDOW_SIZE'] for c in clients] or [0]))])
    return 0


# --- the answering side
class Server(Peer):
    def __init__(self, loop, sock, name, opts):
        super().__init__(loop, sock, name, settings_of(opts.settings), opts)
        self.ready, self.kind, self.h1 = True, None, None

    def arrived(self):
        if self.kind is None:
            head = bytes(self.inbuf[:len(PREFACE)])
            if head == PREFACE:
                self.kind = 'h2'
                del self.inbuf[:len(PREFACE)]
                self.loop.count['H2_CONNECTIONS'] += 1
                self.say('HTTP2 PREFACE OK')
                self.start(False)
            elif PREFACE.startswith(head):
                return
            else:
                self.kind = 'h1'
                self.loop.count['H1_CONNECTIONS'] += 1
                self.say('HTTP1')
        if self.kind == 'h2':
            self.feed()
        else:
            self.feed_h1()

    def feed_h1(self):
        while True:
            at = self.inbuf.find(b'\r\n\r\n')
            if at < 0:
                return
            lines = bytes(self.inbuf[:at]).split(b'\r\n')
            fields = [tuple(p.strip() for p in line.split(b':', 1)) for line in lines[1:] if b':' in line]
            named = {k.lower(): v for k, v in fields}
            length = length_of(named.get(b'content-length') or b'0')
            chunked = b'chunked' in named.get(b'transfer-encoding', b'').lower()
            rest = bytes(self.inbuf[at + 4:])
            if chunked:
                body, used = self.chunks(rest)
                if used < 0:
                    return
            else:
                if len(rest) < length:
                    return
                body, used = rest[:length], length
            del self.inbuf[:at + 4 + used]
            self.loop.count['REQUESTS'] += 1
            self.loop.count['H1_REQUESTS'] += 1
            self.loop.count['DATA_BYTES'] += len(body)
            n = self.loop.count['H1_REQUESTS']
            self.loop.dirty = True
            if self.opts.verbose or n <= self.opts.show:
                self.loop.say('%s REQ%d %s HEADER_BYTES=%d BODY_BYTES=%d' % (self.name, n, printable(lines[0], 120), at, len(body)))
                for name, value in fields:
                    self.loop.say('%s REQ%d RX HEADER %s: %s' % (self.name, n, printable(name).lower(), printable(value)))
            if self.opts.no_response:
                continue
            data, said = b''.join(body_parts(self.opts)) or b'ok\n', named.get(b'connection', b'').lower()
            leave = b'close' in said or lines[0].endswith(b'HTTP/1.0') and b'keep-alive' not in said
            extra = pairs(self.opts.header) + (padding(self.opts.pad, self.opts.pad_each) if self.opts.pad else [])
            reply = ('HTTP/1.1 %d OK\r\nContent-Length: %d\r\n' % (self.opts.status, len(data)) + ''.join('%s: %s\r\n' % x for x in extra) + ('Connection: close\r\n' if leave else '') + '\r\n').encode('latin-1')
            reply += b'' if lines[0].startswith(b'HEAD ') else data
            self.loop.after(self.opts.delay, lambda reply=reply, leave=leave: self.write(reply, leave))

    @staticmethod
    def chunks(data):
        body, at = b'', 0
        while True:
            end = data.find(b'\r\n', at)
            if end < 0:
                return b'', -1
            size = length_of(data[at:end].split(b';')[0], 16)
            if len(data) < end + 2 + size + 2:
                return b'', -1
            if size == 0:
                return body, end + 4
            body, at = body + data[end + 2:end + 2 + size], end + 2 + size + 2

    def write(self, data, leave=False):
        if not self.closed:
            self.outbuf += data
            self.leaving = self.leaving or leave
            self.loop.flush(self)

    def refuse(self):
        if self.kind == 'h1':
            self.write(b'HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n', True)
        else:
            super().refuse()

    def on_headers(self, stream, fields, end, size):
        named = {k.decode('latin-1'): printable(v) for k, v in fields}
        if stream.got_headers:
            self.say('RX TRAILERS END_STREAM=%d FIELDS=%d BYTES=%d LIST_BYTES=%d' % (end, len(fields), size, list_bytes(fields)), stream)
            self.show_fields(stream, fields, 'TRAILER')
            self.loop.count['TRAILERS'] += 1
        else:
            self.streams[stream.id] = stream
            stream.got_headers, stream.head = True, named.get(':method') == 'HEAD'
            self.live[stream.id] = stream
            self.loop.count['REQUESTS'] += 1
            self.loop.count['H2_REQUESTS'] += 1
            self.say('RX HEADERS METHOD=%s PATH=%s AUTHORITY=%s END_STREAM=%d FIELDS=%d BYTES=%d LIST_BYTES=%d' % (named.get(':method'), named.get(':path'), named.get(':authority'), end, len(fields), size, list_bytes(fields)), stream)
            self.show_fields(stream, fields, 'HEADER')
            if len(self.live) > self.peak:
                self.live = {k: s for k, s in self.live.items() if s.active()}
                self.peak = max(self.peak, len(self.live))
                self.loop.peak = max(self.loop.peak, self.peak)
            if self.opts.respond_on == 'headers' or end:
                self.loop.after(self.opts.delay, lambda: self.answer(stream))
        if end:
            stream.got_end = True
            self.loop.count['REQUESTS_COMPLETE'] += 1
            if self.opts.echo and stream.answered:
                self.finish(stream)
            elif self.opts.respond_on == 'end' and ':method' not in named:
                self.loop.after(self.opts.delay, lambda: self.answer(stream))

    def on_data(self, stream, payload, end):
        if self.opts.echo and not stream.answered:
            stream.waiting.append(payload)
        elif self.opts.echo and not stream.sent_end:
            self.send(stream, payload, False)
        if end:
            stream.got_end = True
            self.loop.count['REQUESTS_COMPLETE'] += 1
            if self.opts.echo and stream.answered:
                self.finish(stream)
            elif self.opts.respond_on == 'end' and not stream.answered:
                self.loop.after(self.opts.delay, lambda: self.answer(stream))

    def answer(self, stream):
        opts = self.opts
        if self.closed or stream.reset or stream.answered or opts.no_response:
            return
        stream.answered = True
        self.loop.count['ANSWERED'] += 1
        extra = padding(opts.pad, opts.pad_each) if opts.pad else []
        parts = body_parts(opts)
        tail = bool(opts.trailer or opts.trailer_pad)
        block = b''.join(field(k, v) for k, v in [(':status', str(opts.status))] + pairs(opts.header)) + b''.join(field(k, v, not opts.no_index) for k, v in extra)
        end = stream.head or not parts and not tail and not opts.echo
        size = self.headers(stream, block, end)
        self.say('TX HEADERS STATUS=%d BYTES=%d END_STREAM=%d' % (opts.status, size, end), stream)
        if stream.head:
            self.loop.flush(self)
            return
        if opts.echo:
            for payload in stream.waiting:
                self.send(stream, payload, False)
            self.loop.flush(self)
            if stream.got_end:
                self.finish(stream)
            return
        for n, part in enumerate(parts):
            last = n == len(parts) - 1 and not tail
            self.loop.after(n * opts.chunk_interval, lambda part=part, last=last: self.later(stream, part, last))
        if tail:
            self.loop.after(max(0, len(parts) - 1) * opts.chunk_interval, lambda: self.finish(stream))
        self.loop.flush(self)

    def later(self, stream, part, last):
        if not self.closed and not stream.reset:
            self.send(stream, part, last)
            self.loop.flush(self)

    def finish(self, stream):
        opts = self.opts
        if self.closed or stream.reset or stream.sent_end:
            return
        fields = pairs(opts.trailer) + (padding(opts.trailer_pad, opts.pad_each) if opts.trailer_pad else [])
        if not fields:
            self.later(stream, b'', True)
            return
        block, end = b''.join(field(k, v) for k, v in fields), not opts.trailers_open

        def trailers():
            size = self.headers(stream, block, end)
            self.say('TX TRAILERS FIELDS=%d BYTES=%d END_STREAM=%d' % (len(fields), size, end), stream)
            if opts.data_after_trailers:
                self.frame(DATA, 1, stream.id, b'd' * min(opts.data_after_trailers, 16384))
                self.window -= min(opts.data_after_trailers, 16384)
                stream.sent_end = True
                self.say('TX DATA AFTER TRAILERS BYTES=%d' % min(opts.data_after_trailers, 16384), stream)
        stream.queue.append((trailers, False))
        self.pump(stream)
        self.loop.flush(self)

    def on_close(self):
        if self.kind is None:
            self.loop.count['EMPTY_CONNECTIONS'] += 1


def serve(opts):
    loop, peers, stop = Loop(opts), [], []
    loop.peak = 0
    raise_limit(100000)
    family = socket.AF_INET6 if ':' in opts.listen else socket.AF_INET
    listener = socket.socket(family, socket.SOCK_STREAM)
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind((opts.listen, opts.port))
    listener.listen(4096)
    listener.setblocking(False)

    def accept():
        while True:
            try:
                sock, address = listener.accept()
            except (BlockingIOError, InterruptedError):
                return
            except OSError as problem:  # no file descriptor left, most likely: the connection waits, and is asked for again later
                loop.count['ACCEPT_FAILED'] += 1
                if loop.count['ACCEPT_FAILED'] == 1:
                    loop.say('ACCEPT FAILED %s' % problem)
                loop.selector.unregister(listener)
                loop.after(0.5, lambda: loop.selector.register(listener, selectors.EVENT_READ, accept))
                return
            sock.setblocking(False)
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            peer = Server(loop, sock, 'P%d' % (len(peers) + 1), opts)
            peers.append(peer)
            peer.say('ACCEPT FROM=%s PORT=%d' % address[:2])
            loop.watch(peer)

    loop.selector.register(listener, selectors.EVENT_READ, accept)
    signal.signal(signal.SIGTERM, lambda *_: stop.append(1))
    loop.say('READY PORT=%d' % listener.getsockname()[1])
    loop.dirty = False

    def report():
        count = loop.count
        loop.summary([
            ('CONNECTIONS', len(peers)), ('H2_CONNECTIONS', count['H2_CONNECTIONS']), ('H1_CONNECTIONS', count['H1_CONNECTIONS']), ('EMPTY_CONNECTIONS', count['EMPTY_CONNECTIONS']),
            ('OPEN_CONNECTIONS', sum(not p.closed for p in peers)), ('CLOSED_BY_PEER', count['CLOSED_BY_PEER']), ('REQUESTS', count['REQUESTS']), ('H2_REQUESTS', count['H2_REQUESTS']), ('H1_REQUESTS', count['H1_REQUESTS']),
            ('REQUESTS_COMPLETE', count['REQUESTS_COMPLETE']), ('ANSWERED', count['ANSWERED']), ('TRAILERS', count['TRAILERS']), ('PEAK_STREAMS', loop.peak), ('DATA_BYTES', count['DATA_BYTES']),
            ('RESET', count['RESET']), ('GOAWAY', count['GOAWAY'])])

    begin = quiet = time.monotonic()
    while not stop and time.monotonic() - begin < opts.run:
        before = loop.dirty
        loop.dirty = False
        loop.turn(0.2)
        if loop.dirty:
            quiet = time.monotonic()
        elif before and time.monotonic() - quiet < 0.8:
            loop.dirty = True
        elif before:
            report()
    report()
    return 0


def raise_limit(wanted):
    try:
        import resource
        soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
        need = wanted + 64
        if hard != resource.RLIM_INFINITY:
            need = min(need, hard)
        if need > soft:
            resource.setrlimit(resource.RLIMIT_NOFILE, (need, hard))
    except (ImportError, ValueError, OSError):
        pass


def main(argv):
    parser = argparse.ArgumentParser(prog='h2peer.py', description='One side of an HTTP/2 (h2c, prior knowledge) exchange; every frame seen becomes a line.')
    sub = parser.add_subparsers(dest='role')
    sub.required = True
    for role in ('request', 'serve'):
        p = sub.add_parser(role)
        if role == 'request':
            p.add_argument('host'); p.add_argument('port', type=int)
            p.add_argument('--bind', help='source address')
            p.add_argument('--connections', type=int, default=1); p.add_argument('--connect-rate', type=int, default=200, help='new connections every 0.1 s')
            p.add_argument('--streams', type=int, default=1, help='requests at once on each connection')
            p.add_argument('--repeat', type=int, default=1, help='send that many rounds of --streams on the same connection'); p.add_argument('--repeat-interval', type=float, default=5)
            p.add_argument('--method'); p.add_argument('--path', default='/'); p.add_argument('--authority'); p.add_argument('--no-authority', action='store_true')
            p.add_argument('--open', action='store_true', help='leave the streams open: no END_STREAM'); p.add_argument('--end-after', type=float, default=0, help='with --open: end them after that many seconds')
            p.add_argument('--table-size-update', type=int, help='start each header block with this dynamic table size update')
            p.add_argument('--wait', type=float, default=10, help='seconds to wait for the answers, from the last connection on'); p.add_argument('--hold', type=float, default=0, help='then keep the connections open that long')
        else:
            p.add_argument('port', type=int); p.add_argument('--listen', default='', help='address, every IPv4 address without it, :: for IPv6')
            p.add_argument('--run', type=float, default=600, help='seconds until it ends by itself')
            p.add_argument('--delay', type=float, default=0, help='seconds before each answer'); p.add_argument('--no-response', action='store_true')
            p.add_argument('--respond-on', choices=['end', 'headers'], default='end'); p.add_argument('--status', type=int, default=200)
            p.add_argument('--echo', action='store_true', help='answer at once and send every DATA frame back as it comes (bidirectional)')
            p.add_argument('--trailer-pad', type=int, default=0, help='trailers of that many bytes'); p.add_argument('--trailers-open', action='store_true', help='trailers without END_STREAM')
            p.add_argument('--data-after-trailers', type=int, default=0)
        p.add_argument('--settings', help='NAME=number,... sent in the first SETTINGS frame')
        p.add_argument('--no-settings-ack', action='store_true'); p.add_argument('--no-window-update', action='store_true')
        p.add_argument('--header', action='append', metavar='name=value'); p.add_argument('--trailer', action='append', metavar='name=value')
        p.add_argument('--pad', type=int, default=0, help='extra header fields that take that many bytes of a dynamic table'); p.add_argument('--pad-each', type=int, default=1000)
        p.add_argument('--no-index', action='store_true', help='send them without adding them to the dynamic table')
        p.add_argument('--body', type=int, default=0, help='body bytes'); p.add_argument('--chunks', type=int, default=1, help='in that many DATA parts'); p.add_argument('--chunk-interval', type=float, default=0)
        p.add_argument('--grpc-message', action='append', metavar='text', help='one gRPC message, five bytes of prefix and the text')
        p.add_argument('--show', type=int, default=5, help='streams of a connection shown frame by frame'); p.add_argument('--verbose', action='store_true', help='all of them')
    opts = parser.parse_args(argv)
    if opts.role == 'serve' and opts.echo:
        opts.respond_on = 'headers'
    return request(opts) if opts.role == 'request' else serve(opts)


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except KeyboardInterrupt:
        sys.exit(130)
