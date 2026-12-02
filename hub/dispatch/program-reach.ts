// Reaching a verification program a member installed, before it is registered (D06 R[9]): reading the certificate its listener
// presents, and one authenticated call. Nothing here trusts what it reads: the caller compares the certificate with the digest the
// installation reported, and only then is the key sent, over a connection that accepts that certificate alone.
import { request } from 'node:https';
import { connect } from 'node:tls';

export interface ProgramReach {
  /** The certificate the listener at host:port presents, as DER; null when nothing answers in time. */
  certificate(host: string, port: number): Promise<Uint8Array | null>;
  /** One call of the program with its key, trusting only the given certificate: the HTTP status, or null when nothing answers. */
  ping(endpoint: string, certificatePem: string, key: string): Promise<number | null>;
}

const TIMEOUT_MS = 10_000;

export const programReach: ProgramReach = {
  certificate(host, port) {
    return new Promise((resolve) => {
      // Read, not trusted: whether it is the right certificate is decided by its digest.
      const socket = connect({ host, port, rejectUnauthorized: false, timeout: TIMEOUT_MS }, () => {
        const raw = socket.getPeerCertificate(false)?.raw;
        socket.end();
        resolve(raw === undefined ? null : new Uint8Array(raw));
      });
      socket.once('timeout', () => { socket.destroy(); resolve(null); });
      socket.once('error', () => resolve(null));
    });
  },
  ping(endpoint, certificatePem, key) {
    return new Promise((resolve) => {
      const body = JSON.stringify({ jsonrpc: '2.0', id: 'attach', method: 'ping', params: {} });
      const call = request(endpoint, {
        method: 'POST',
        ca: certificatePem,
        timeout: TIMEOUT_MS,
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + key, 'content-length': String(Buffer.byteLength(body)) },
      }, (response) => {
        response.resume();
        response.once('end', () => resolve(response.statusCode ?? null));
        response.once('error', () => resolve(null));
      });
      call.once('timeout', () => { call.destroy(); resolve(null); });
      call.once('error', () => resolve(null));
      call.end(body);
    });
  },
};
