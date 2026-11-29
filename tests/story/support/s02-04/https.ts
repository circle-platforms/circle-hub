// A Hub that serves its console over its own built-in HTTPS as well as over plain loopback HTTP, the way a Hub installed with
// an internal address does: the real server application on a temporary PostgreSQL with real accounts, a server certificate
// signed by a private certificate authority (the same issuing code `circle-hub tls init` uses), and the certificate and key
// handed to the application as `serve` hands them. Nothing leaves the loopback interface.
import { X509Certificate } from 'node:crypto';
import { join } from 'node:path';
import type { HubConfig } from '../../../../hub/config/index.ts';
import { createAuthority, issueServerCertificate } from '../../../../hub/platform/tls.ts';
import { createApp } from '../../../../hub/server/app.ts';
import { SYNTHETIC_CONSOLE_PASSWORD, fakeDeps } from '../../../../hub/server/testing.ts';
import { startPostgres } from '../../../../hub/testing/postgres.ts';
import { openTestRecords } from '../../../../hub/testing/records.ts';
import { Browser } from './browser.ts';

export interface HttpsHub {
  httpPort: number;
  httpsPort: number;
  /** The certificate the HTTPS listener presents: what a browser's "not trusted" warning is about. */
  serverCertificate: X509Certificate;
  /** Its SHA-256 fingerprint as browsers show it: pairs of upper-case hex digits separated by colons. */
  fingerprint: string;
  /** The certificate authority's own fingerprint, which is not the certificate a browser warns about. */
  authorityFingerprint: string;
  adminName: string;
  adminPassword: string;
  /** Someone at a browser on the plain loopback HTTP address. */
  plain(): Browser;
  /** Someone at a browser on the HTTPS address (the private authority is the only thing the connection is checked against). */
  encrypted(): Browser;
  close(): Promise<void>;
}

export async function openHttpsHub(): Promise<HttpsHub> {
  const postgres = await startPostgres();
  const records = await openTestRecords({ postgres });
  let app: ReturnType<typeof createApp> | undefined;
  const closeAll = async (): Promise<void> => {
    await app?.close().catch(() => undefined);
    await records.close().catch(() => undefined);
    await postgres.stop().catch(() => undefined);
  };
  try {
    await records.principals.bootstrapAdmin('synthetic-admin', { password: SYNTHETIC_CONSOLE_PASSWORD, mustChange: false });
    const authority = createAuthority();
    const tls = issueServerCertificate(authority, []);
    const config: HubConfig = {
      dataDir: records.dataDir,
      logDir: join(records.dataDir, 'logs'),
      host: '127.0.0.1',
      port: 0,
      https: { host: '127.0.0.1', port: 0 },
      database: records.database,
      limits: { ...records.config.limits },
    };
    const { deps } = fakeDeps(config, records);
    app = createApp(deps, { tls, codeRoot: records.dataDir, log: () => undefined, closeTimeoutMs: 5000 });
    const listening = await app.listen();
    if (listening.https === undefined) throw new Error('the application did not open its HTTPS listener');
    const httpsPort = listening.https.port;
    return {
      httpPort: listening.port,
      httpsPort,
      serverCertificate: new X509Certificate(tls.cert),
      fingerprint: new X509Certificate(tls.cert).fingerprint256,
      authorityFingerprint: new X509Certificate(authority.cert).fingerprint256,
      adminName: 'synthetic-admin',
      adminPassword: SYNTHETIC_CONSOLE_PASSWORD,
      plain: () => new Browser({ port: listening.port }),
      encrypted: () => new Browser({ port: httpsPort, ca: authority.cert }),
      close: closeAll,
    };
  } catch (error) {
    await closeAll();
    throw error;
  }
}

/** The SHA-256 fingerprints a page spells out: 32 hex pairs (colon, dash or space separated) or 64 hex digits, as lower-case hex. */
export function fingerprintsIn(text: string): string[] {
  const found = text.match(/(?:[0-9A-Fa-f]{2}[:\s-]){31}[0-9A-Fa-f]{2}|(?<![0-9A-Fa-f])[0-9A-Fa-f]{64}(?![0-9A-Fa-f])/g) ?? [];
  return found.map((value) => value.replace(/[^0-9A-Fa-f]/g, '').toLowerCase());
}

/** A fingerprint as `fingerprintsIn` returns it, for comparison. */
export const plainHex = (fingerprint: string): string => fingerprint.replace(/[^0-9A-Fa-f]/g, '').toLowerCase();
