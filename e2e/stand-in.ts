import { randomBytes, randomUUID } from 'node:crypto';
import http, { type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http';
import https from 'node:https';
import net, { type AddressInfo, type Server, type Socket } from 'node:net';

// One HTTPS server answers as the customer's app, Permit's API, Permit's elements and a foreign
// site, by host name. The browser reaches it through a proxy that refuses every other host.
export const ENV_ID = '0123456789abcdef0123456789abcdef';
export const APP = 'https://app.customer.test';
export const AUTH = 'https://auth.customer.test';
export const API = 'https://api.permit.test';
export const SESSION = `https://${ENV_ID}.embed.api.permit.test`;
export const EMBED = 'https://embed.permit.test';
export const FOREIGN = 'https://foreign.test';
export const INVITE = randomUUID();
export const APPROVE = `${SESSION}/v2/auth/${ENV_ID}/user_invites/${INVITE}/approve`;
export const FRONTEND_LOGIN = `${API}/v2/auth/${ENV_ID}/elements_fe_login_as`;
export const LOGIN_PAGE = `${SESSION}/v2/auth/login_elements`;
export const LOGOUT = `${SESSION}/v2/auth/logout`;
const ME = `${SESSION}/v2/auth/me`;

export interface Received {
  /** The method and the address without its query, e.g. `GET https://api.permit.test/path`. */
  route: string;
  url: URL;
  headers: IncomingHttpHeaders;
  body: string;
}

/** An answer, or no answer: `drop` closes the connection, `never` leaves the request open. */
export type Reply =
  | 'drop'
  | 'never'
  | { status?: number; headers?: OutgoingHttpHeaders; body?: string; unfinished?: boolean };

type Handler = (request: Received) => Reply | Promise<Reply>;

interface Session {
  user: string;
  tenant: string;
}

export interface Resources {
  certificate: { key: string; cert: string };
  /** The customer's app, bundled with the built SDK, by how it loads the SDK. */
  scripts: Record<'import' | 'require', string>;
}

export function json(value: unknown, status = 200): Reply {
  return {
    status,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(value),
  };
}

export function html(body: string, headers: OutgoingHttpHeaders = {}): Reply {
  return {
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
    body: `<!doctype html>${body}`,
  };
}

export function redirect(location: string): Reply {
  return { status: 302, headers: { location } };
}

/** A page that posts `message` to the page that frames it. */
export function postingPage(message: object): Reply {
  return html(`<script>parent.postMessage(${JSON.stringify(message)}, '*')</script>`);
}

/** Permit's page for a refused login. It is not on the origin that holds the session. */
export function refusalPage(reason: string): string {
  return `${EMBED}/static/embed_error.html?error=${encodeURIComponent(reason)}`;
}

// Shows whose session it has. With elementsToken=true it takes the session from the page, and
// counts the different tokens it got.
const ELEMENT = `<p>loading</p><script>
  const state = document.querySelector('p');
  const show = async (headers) => {
    const answer = await fetch('${ME}', { credentials: 'include', headers });
    const { actor } = await answer.json();
    state.textContent = answer.ok ? actor.key + ' in ' + actor.tenant_id : 'no session';
  };
  if (new URLSearchParams(location.search).get('elementsToken') === 'true') {
    const tokens = new Set();
    addEventListener('message', ({ data, origin, source }) => {
      if (source !== parent || data?.type !== 'permitToken') return;
      document.body.dataset.tokens = tokens.add(data.permitToken).size;
      source.postMessage({ type: 'permitTokenReceived' }, origin);
      show({ authorization: 'Bearer ' + data.permitToken });
    });
    state.textContent = 'waiting for a token';
  } else show({});
</script>`;

export function elementPage(): Reply {
  return html(ELEMENT);
}

const ERROR_PAGE = `<script>
  parent.postMessage({ success: false, error: location.search.split('error=')[1] }, '*');
</script>`;

const APP_COOKIE = 'Domain=customer.test; Path=/; HttpOnly; Secure';
const SESSION_COOKIE = 'Path=/; HttpOnly; Secure; SameSite=None; Partitioned';

// The page that may call `url` from another origin.
function allowedOrigin(url: string, origin: string | undefined): string | undefined {
  const callers = new Map([
    [APPROVE, origin],
    [FRONTEND_LOGIN, origin],
    [ME, EMBED],
    [`${AUTH}/login`, APP],
  ]);
  return callers.get(url) === origin ? origin : undefined;
}

function cookie(headers: IncomingHttpHeaders, name: string): string {
  const pairs = headers.cookie?.split('; ') ?? [];
  return pairs.find((pair) => pair.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
}

function bearer({ authorization = '' }: IncomingHttpHeaders): string {
  return authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : '';
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return (server.address() as AddressInfo).port;
}

export class StandIn {
  /** Requests to the customer's login routes and to Permit, in order. Pages are left out. */
  readonly received: Received[] = [];
  /** What a test must not cause: an unexpected request, or a secret that something printed. */
  readonly problems = new Set<string>();
  /** The Content-Security-Policy of the customer's page. */
  policy: string | undefined;
  proxyUrl = '';

  private readonly secrets = new Map<string, string>();
  private readonly users = new Map<string, string>();
  private readonly loginLinks = new Map<string, Session>();
  private readonly sessions = new Map<string, Session>();
  private readonly sockets = new Set<Socket>();
  private readonly servers: Server[] = [];
  private readonly pages: Map<string, Handler>;
  private readonly routes: Map<string, Handler>;

  constructor(private readonly resources: Resources) {
    this.pages = new Map<string, Handler>([
      [`GET ${APP}/`, ({ url }) => this.customerPage(url)],
      [`GET ${APP}/favicon.ico`, () => ({ status: 204 })],
      [`GET ${APP}/sdk/import.js`, () => this.script('import')],
      [`GET ${APP}/sdk/require.js`, () => this.script('require')],
      [`GET ${EMBED}/element`, elementPage],
      [`GET ${EMBED}/static/embed_error.html`, () => html(ERROR_PAGE)],
      [`GET ${ME}`, (request) => this.me(request)],
    ]);
    this.routes = new Map<string, Handler>([
      [`GET ${APP}/login`, (request) => this.cookieLogin(request)],
      [`POST ${APP}/login`, (request) => this.requestLogin(request)],
      [`POST ${APP}/element-token`, (request) => this.elementToken(request)],
      [`POST ${FRONTEND_LOGIN}`, (request) => this.frontendLogin(request)],
      [`GET ${LOGIN_PAGE}`, (request) => this.loginPage(request)],
      [`GET ${LOGOUT}`, (request) => this.logout(request)],
      [`POST ${APPROVE}`, (request) => this.approve(request)],
    ]);
  }

  async start(): Promise<void> {
    const server = https.createServer(this.resources.certificate, (request, response) => {
      this.answer(request, response).catch(() => {
        this.problems.add(`failed to answer ${request.method} ${request.url?.split('?')[0]}`);
        response.destroy();
      });
    });
    const port = await listen(server);
    const proxy = http.createServer((request, response) => {
      this.problems.add(`unexpected request to ${request.url?.split('?')[0]}`);
      response.writeHead(403).end();
    });
    proxy.on('connect', ({ url = '' }, client: Socket) => {
      if (!url.endsWith('.test:443')) {
        this.problems.add(`unexpected request to ${url}`);
        // Without this, a browser that resets the connection would end the test process.
        client.on('error', () => client.destroy());
        client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
        return;
      }
      const upstream = net.connect(port, '127.0.0.1', () => {
        client.write('HTTP/1.1 200 OK\r\n\r\n');
        upstream.pipe(client).pipe(upstream);
      });
      // A browser closes connections as it likes, and then the other side has to go too.
      for (const [socket, other] of [
        [client, upstream],
        [upstream, client],
      ] as const) {
        this.sockets.add(socket);
        socket.on('error', () => other.destroy());
        socket.on('close', () => {
          this.sockets.delete(socket);
          other.destroy();
        });
      }
    });
    this.proxyUrl = `http://127.0.0.1:${await listen(proxy)}`;
    this.servers.push(proxy, server);
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await Promise.all(this.servers.map((server) => server[Symbol.asyncDispose]()));
  }

  /** Answers `route` with `handler` from now on. */
  on(route: string, handler: Handler): void {
    this.routes.set(route, handler);
  }

  /** Answers the next request for `route` with `reply`, and later ones as before. */
  once(route: string, reply: Reply | Promise<Reply>): void {
    const usual = this.routes.get(route);
    this.routes.set(route, () => {
      if (usual === undefined) this.routes.delete(route);
      else this.routes.set(route, usual);
      return reply;
    });
  }

  /** The routes the SDK asked for, in order. */
  get requests(): string[] {
    return this.received.map(({ route }) => route);
  }

  /** A credential of `user`, of the given kind, for the customer's login routes or for Permit. */
  credential(user: string, kind: string): string {
    const value = this.secret(kind);
    this.users.set(value, user);
    return value;
  }

  /** Reports a secret in `text`, which came from `where`. The secret itself is not repeated. */
  inspect(where: string, text: string): void {
    for (const [value, kind] of this.secrets) {
      if (text.includes(value)) this.problems.add(`${where} shows a ${kind}`);
    }
  }

  private secret(kind: string, prefix = ''): string {
    const value = `${prefix}${randomBytes(16).toString('hex')}`;
    this.secrets.set(value, kind);
    return value;
  }

  private async answer(
    message: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    const url = new URL(`https://${message.headers.host}${message.url}`);
    const address = `${url.origin}${url.pathname}`;
    const route = `${message.method} ${address}`;
    const origin = allowedOrigin(address, message.headers.origin);
    if (origin !== undefined) {
      response.setHeader('access-control-allow-origin', origin);
      response.setHeader('access-control-allow-credentials', 'true');
      response.setHeader('access-control-allow-headers', 'authorization, content-type');
      response.setHeader('vary', 'origin');
    }
    if (message.method === 'OPTIONS' && origin !== undefined) {
      response.writeHead(200).end();
      return;
    }
    let body = '';
    for await (const chunk of message.setEncoding('utf8')) body += chunk;
    const request = { route, url, headers: message.headers, body };
    const page = this.pages.get(route);
    if (page === undefined) this.received.push(request);
    const handler = page ?? this.routes.get(route);
    if (handler === undefined) {
      this.problems.add(`unexpected request ${route}`);
      response.writeHead(404).end();
      return;
    }
    const reply = await handler(request);
    if (reply === 'never') return;
    if (reply === 'drop') {
      response.destroy();
      return;
    }
    response.writeHead(reply.status ?? 200, reply.headers);
    if (reply.unfinished) response.write(reply.body ?? '');
    else response.end(reply.body);
  }

  private customerPage(url: URL): Reply {
    const load = url.searchParams.get('load') ?? 'import';
    return html(`<body><script type="module" src="/sdk/${load}.js"></script></body>`, {
      'set-cookie': `app_session=${this.credential('alice', 'cookie')}; ${APP_COOKIE}`,
      ...(this.policy === undefined ? {} : { 'content-security-policy': this.policy }),
    });
  }

  private script(load: 'import' | 'require'): Reply {
    return { headers: { 'content-type': 'text/javascript' }, body: this.resources.scripts[load] };
  }

  /** A one-time login address for `user`, like the ones Permit gives. */
  loginAddress(user: string, tenant: string): string {
    const link = this.secret('login link');
    this.loginLinks.set(link, { user, tenant });
    return `${LOGIN_PAGE}?token=${link}`;
  }

  private cookieLogin({ url, headers }: Received): Reply {
    const user = this.users.get(cookie(headers, 'app_session'));
    const tenant = url.searchParams.get('tenant');
    if (user === undefined || tenant === null) return json({}, 401);
    return redirect(this.loginAddress(user, tenant));
  }

  private requestLogin({ headers, body }: Received): Reply {
    const user = this.users.get(bearer(headers) || String(headers['x-demo-session']));
    if (user === undefined) return json({}, 401);
    return json({ url: this.loginAddress(user, JSON.parse(body).tenant) });
  }

  /** The answer of the login route that gives an element its token. */
  elementTokenAnswer(user: string, tenant: string): Reply {
    const token = this.secret('element token', 'permit_elements_permit_session_');
    this.sessions.set(token, { user, tenant });
    return json({ url: token });
  }

  private elementToken({ headers, body }: Received): Reply {
    const user = this.users.get(bearer(headers));
    if (user === undefined) return json({}, 401);
    return this.elementTokenAnswer(user, JSON.parse(body).tenant);
  }

  private frontendLogin({ body }: Received): Reply {
    const { user_jwt: jwt, tenant_id: tenant } = JSON.parse(body);
    const user = this.users.get(jwt);
    if (user === undefined) return json({ message: 'The token is not valid' }, 400);
    return json({ error: null, redirect_url: this.loginAddress(user, tenant) });
  }

  private loginPage({ url }: Received): Reply {
    const link = url.searchParams.get('token') ?? '';
    const session = this.loginLinks.get(link);
    // Like Permit, the page of a used or expired link says nothing to the page around it.
    if (session === undefined) return json({ detail: 'Invalid authorization token.' }, 401);
    this.loginLinks.delete(link);
    const id = this.secret('session cookie');
    this.sessions.set(id, session);
    const nonce = randomUUID();
    const answer = { message_type: 'loaded', success: true, me: { actor: { env_id: ENV_ID } } };
    return html(
      `<script nonce="${nonce}">parent.postMessage(${JSON.stringify(answer)}, '*')</script>`,
      {
        'set-cookie': `permit_session=${id}; ${SESSION_COOKIE}`,
        'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'`,
      },
    );
  }

  private approve({ headers }: Received): Reply {
    const user = this.users.get(bearer(headers));
    if (user === undefined) return json({ detail: 'Invalid token.' }, 401);
    return json({ key: user, email: `${user}@example.test` });
  }

  private logout({ headers }: Received): Reply {
    this.sessions.delete(cookie(headers, 'permit_session'));
    return {
      status: 204,
      headers: { 'set-cookie': `permit_session=; Max-Age=0; ${SESSION_COOKIE}` },
    };
  }

  private me({ route, headers }: Received): Reply {
    // Only elements ask this. It is not in `received`, so nothing else would show another caller.
    if (headers.origin !== EMBED) this.problems.add(`unexpected request ${route}`);
    const session = this.sessions.get(bearer(headers) || cookie(headers, 'permit_session'));
    if (session === undefined) return json({ detail: 'Invalid authorization token.' }, 401);
    return json({ actor: { key: session.user, tenant_id: session.tenant, env_id: ENV_ID } });
  }
}
