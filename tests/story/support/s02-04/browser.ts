// A person at a browser, for the story tests of steps 02 to 04: the cookies a browser keeps between requests, forms read from
// the page they came from (the hidden CSRF field included), and what a person can read on a page (its text without markup)
// instead of the markup. Plain HTTP, or HTTPS checked against the certificate authority of the Hub under test.
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';

export interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

export interface BrowserTarget {
  port: number;
  /** PEM of the certificate authority the HTTPS listener's certificate must chain to; without it the target is plain HTTP. */
  ca?: string;
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'" };
const decode = (text: string): string => text.replace(/&(?:amp|lt|gt|quot|#39|#x27);/g, (entity) => ENTITIES[entity] ?? entity);

/**
 * What a person reads on a page: the text of the body without markup, scripts, styles and the brand line, entities decoded,
 * white space collapsed. Attribute text (tooltips, field values) is not read.
 */
export function visibleText(html: string): string {
  const withoutHead = html.replace(/<head[\s\S]*?<\/head>/gi, ' ');
  const withoutCode = withoutHead.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ');
  const withoutBrand = withoutCode.replace(/<div class="ch-brand">[\s\S]*?<\/div>/i, ' ');
  return decode(withoutBrand.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** The start of a long text, for the message of an assertion. */
export function brief(text: string, limit = 500): string {
  return text.length <= limit ? text : `${text.slice(0, limit)} …（共 ${text.length} 字）`;
}

/** The hidden fields of the page's forms (the CSRF field among them), by name. */
export function hiddenFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const [tag] of html.matchAll(/<input\b[^>]*>/gi)) {
    const attributes = new Map<string, string>();
    for (const [, name, value] of tag.matchAll(/([\w-]+)="([^"]*)"/g)) attributes.set(name, decode(value));
    const name = attributes.get('name');
    if (attributes.get('type') === 'hidden' && name !== undefined) fields[name] = attributes.get('value') ?? '';
  }
  return fields;
}

export class Browser {
  readonly #target: BrowserTarget;
  readonly #jar = new Map<string, string>();

  constructor(target: BrowserTarget) {
    this.#target = target;
  }

  get origin(): string {
    return `${this.#target.ca === undefined ? 'http' : 'https'}://127.0.0.1:${this.#target.port}`;
  }

  /** The value of a cookie the browser holds now. */
  cookie(name: string): string | undefined {
    return this.#jar.get(name);
  }

  /** The session cookie, whichever of its two names the connection uses. */
  get session(): string | undefined {
    return this.cookie('circle_hub_session') ?? this.cookie('__Secure-circle_hub_session');
  }

  /** A browser with a copy of these cookies (the same person on another tab). */
  clone(): Browser {
    const copy = new Browser(this.#target);
    for (const [name, value] of this.#jar) copy.#jar.set(name, value);
    return copy;
  }

  send(path: string, options: { method?: 'GET' | 'POST'; form?: Record<string, string> } = {}): Promise<Reply> {
    const method = options.method ?? (options.form === undefined ? 'GET' : 'POST');
    const headers: Record<string, string> = { host: `127.0.0.1:${this.#target.port}` };
    if (this.#jar.size > 0) headers.cookie = [...this.#jar].map(([name, value]) => `${name}=${value}`).join('; ');
    const body = options.form === undefined ? undefined : new URLSearchParams(options.form).toString();
    if (body !== undefined) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      headers.origin = this.origin;
      headers.referer = `${this.origin}${path}`;
    }
    return new Promise((resolve, reject) => {
      const base = { host: '127.0.0.1', port: this.#target.port, path, method, headers, setHost: false, agent: false };
      const onReply = (res: import('node:http').IncomingMessage): void => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          this.#keep(res.headers['set-cookie'] ?? []);
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') });
        });
      };
      const request = this.#target.ca === undefined ? httpRequest(base, onReply) : httpsRequest({ ...base, ca: this.#target.ca }, onReply);
      request.on('error', reject);
      request.end(body);
    });
  }

  get(path: string): Promise<Reply> {
    return this.send(path);
  }

  post(path: string, form: Record<string, string>): Promise<Reply> {
    return this.send(path, { form });
  }

  /** Opens the sign-in page and submits the form the way a person does. */
  async signIn(username: string, password: string): Promise<Reply> {
    const page = await this.get('/console/login');
    return this.post('/console/login', { ...hiddenFields(page.body), username, password });
  }

  /** Opens a page with a form, adds the fields a person types to its hidden ones, and submits them to `action`. */
  async submit(page: string, action: string, typed: Record<string, string>): Promise<Reply> {
    const opened = await this.get(page);
    if (opened.status !== 200) throw new Error(`${page} did not open: ${opened.status}`);
    return this.post(action, { ...hiddenFields(opened.body), ...typed });
  }

  #keep(setCookies: readonly string[]): void {
    for (const line of setCookies) {
      const [pair, ...attributes] = line.split(';').map((part) => part.trim());
      const at = pair.indexOf('=');
      if (at <= 0) continue;
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      const ended = value === '' || attributes.some((attribute) => /^max-age=0$/i.test(attribute));
      if (ended) this.#jar.delete(name);
      else this.#jar.set(name, value);
    }
  }
}
