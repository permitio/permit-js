import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';

import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { build } from 'vite';

import type {
  ApproveError as ApproveErrorClass,
  ApproveOptions,
  ElementOptions,
  ElementsError as ElementsErrorClass,
  ElementsErrorCode,
  LoginMethod as LoginMethodValues,
  PermitJs,
} from '#src/index';
import { API, EMBED, ENV_ID, INVITE, type Resources, StandIn } from '#e2e/stand-in';

declare global {
  // What the customer's page sets, see customer/.
  var permit: PermitJs;
  var ApproveError: typeof ApproveErrorClass;
  var ElementsError: typeof ElementsErrorClass;
  var LoginMethod: typeof LoginMethodValues;
  // What the page fixture sets.
  var report: (where: string, text: string) => Promise<void>;
  var textOf: (value: unknown) => string;
}

function makeCertificate(): Resources['certificate'] {
  const directory = mkdtempSync(join(tmpdir(), 'permit-js-e2e-'));
  try {
    const [key, cert] = [join(directory, 'key'), join(directory, 'cert')];
    const kind = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'];
    const files = ['-keyout', key, '-out', cert];
    const args = ['req', '-x509', '-days', '2', '-subj', '/CN=permit-js-e2e', ...kind, ...files];
    execFileSync('openssl', args, { stdio: 'pipe' });
    return { key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Bundles a customer's app, which gets the built SDK through the package's exports, or another
 * version of it from the folder `sdk`.
 */
export async function bundle(entry: string, sdk?: string): Promise<string> {
  const result = await build({
    configFile: false,
    root: import.meta.dirname,
    logLevel: 'warn',
    resolve: { alias: sdk === undefined ? {} : { '@permitio/permit-js': sdk } },
    build: { write: false, minify: false, lib: { entry, formats: ['es'], fileName: 'app' } },
  });
  const [output] = [result].flat();
  if (output === undefined || !('output' in output)) throw new Error(`${entry} gave no bundle`);
  return output.output[0].code;
}

/**
 * Runs in every frame before its scripts. Reports everything inside whatever is printed, not only
 * its text.
 */
function watchConsole(): void {
  globalThis.textOf = (root) => {
    const seen = new Set<unknown>();
    const texts: string[] = [];
    const visit = (value: unknown, depth: number): void => {
      if (typeof value !== 'object' || value === null) {
        texts.push(String(value));
        return;
      }
      if (depth > 8 || seen.has(value) || value instanceof Node || value instanceof Window) return;
      seen.add(value);
      if (value instanceof Request || value instanceof Response) {
        texts.push(value.url);
        visit(value.headers, depth + 1);
      }
      if (Symbol.iterator in value) {
        for (const item of value as Iterable<unknown>) visit(item, depth + 1);
      }
      for (const key of Reflect.ownKeys(value)) visit(Reflect.get(value, key), depth + 1);
    };
    visit(root, 0);
    return texts.join('\n');
  };
  const methods = console as unknown as Record<string, unknown>;
  for (const [name, print] of Object.entries(methods)) {
    if (typeof print === 'function') {
      methods[name] = (...args: unknown[]) => {
        void globalThis.report(`console.${name}`, globalThis.textOf(args));
        print.apply(console, args);
      };
    }
  }
}

export const test = base.extend<{ standIn: StandIn; printed: string[] }, { resources: Resources }>({
  resources: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright reads the names from this pattern.
    async ({}, use) => {
      const [viaImport, viaRequire] = await Promise.all(
        ['customer/import.js', 'customer/require.cjs'].map((entry) => bundle(entry)),
      );
      await use({
        certificate: makeCertificate(),
        scripts: { import: viaImport ?? '', require: viaRequire ?? '' },
      });
    },
    { scope: 'worker' },
  ],
  standIn: async ({ resources }, use) => {
    const standIn = new StandIn(resources);
    await standIn.start();
    await use(standIn);
    await standIn.stop();
    expect([...standIn.problems]).toEqual([]);
  },
  proxy: async ({ standIn }, use) => {
    await use({ server: standIn.proxyUrl });
  },
  // oxlint-disable-next-line no-empty-pattern -- Playwright reads the names from this pattern.
  printed: async ({}, use) => {
    await use([]);
  },
  page: async ({ page, standIn, printed }, use) => {
    await page.exposeBinding('report', (_source, where: string, text: string) => {
      standIn.inspect(where, text);
    });
    await page.addInitScript(watchConsole);
    page.on('console', (message) => {
      printed.push(`${message.type()}: ${message.text()}`);
      standIn.inspect('the console', message.text());
    });
    page.on('pageerror', ({ message, stack }) => {
      standIn.problems.add('an uncaught error');
      // WebKit gives an unhandled rejection no stack.
      standIn.inspect('an uncaught error', `${message}\n${stack}`);
    });
    // The page's time stands still until a test moves it. Between these two calls it runs, and
    // pauseAt() fails when it is later than the time given: a minute is longer than a test's limit.
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(60_000);
    await use(page);
  },
});

type Outcome = { value: unknown } | { rejected: unknown };

/** Calls the SDK in the page. Gives what the promise resolved to or was rejected with. */
export function call(
  page: Page,
  name: 'login' | 'logout' | 'approve',
  options?: object,
): Promise<Outcome> {
  return page.evaluate(
    async ([method, argument]) => {
      try {
        const run = permit.elements[method] as (value: unknown) => Promise<unknown>;
        return { value: await run(argument) };
      } catch (error) {
        await globalThis.report('a rejection', globalThis.textOf(error));
        const { name: type, code, message, status, detail } = error as ApproveErrorClass;
        return { rejected: { name: type, code, message, status, detail } };
      }
    },
    [name, options] as const,
  );
}

/** The outcome of a call that rejects with an ElementsError whose message contains `text`. */
export function failure(code: ElementsErrorCode, text: string, status?: number): Outcome {
  const message = expect.stringContaining(text);
  return { rejected: { name: 'ElementsError', code, message, status } };
}

/** Options of a login as alice to the tenant east, for each login method. */
export const logins = {
  cookie: () => ({ loginUrl: '/login', tenant: 'east', permitApiUrl: API, embedUrl: EMBED }),
  bearer: (standIn: StandIn) => ({
    ...logins.cookie(),
    token: standIn.credential('alice', 'bearer token'),
  }),
  header: (standIn: StandIn) => ({
    ...logins.cookie(),
    headers: { 'X-Demo-Session': standIn.credential('alice', 'header value') },
  }),
  frontendOnly: (standIn: StandIn) => ({
    userJwt: standIn.credential('alice', 'JWT'),
    tenant: 'east',
    envId: ENV_ID,
    permitApiUrl: API,
    embedUrl: EMBED,
  }),
  supportsPrivateBrowser: (standIn: StandIn) => ({
    loginUrl: '/element-token',
    tenant: 'east',
    token: standIn.credential('alice', 'bearer token'),
    permitApiUrl: API,
    embedUrl: EMBED,
  }),
};

export function login(page: Page, method: keyof typeof logins, options: object): Promise<Outcome> {
  return call(page, 'login', { ...options, loginMethod: method });
}

export function approve(
  page: Page,
  standIn: StandIn,
  options: Partial<ApproveOptions> = {},
): Promise<Outcome> {
  return call(page, 'approve', {
    inviteCode: INVITE,
    email: 'alice@example.test',
    token: standIn.credential('alice', 'JWT'),
    envId: ENV_ID,
    permitApiUrl: API,
    ...options,
  });
}

/** Adds an iframe to the page and gives its body. */
export async function addFrame(page: Page, url: string): Promise<Locator> {
  const id = `frame-${randomUUID()}`;
  await page.evaluate(
    ([src, name]) => {
      const frame = document.createElement('iframe');
      frame.id = name;
      frame.src = src;
      document.body.append(frame);
    },
    [url, id] as const,
  );
  return page.frameLocator(`#${id}`).locator('body');
}

/** Opens an element with mount(), in a container of its own, and gives its body. */
export async function mount(page: Page, options: Partial<ElementOptions> = {}): Promise<Locator> {
  const id = `container-${randomUUID()}`;
  await page.evaluate(
    ([name, given]) => {
      const container = document.createElement('div');
      container.id = name;
      document.body.append(container);
      permit.elements.mount(container, given);
    },
    [id, { element: 'people', envId: ENV_ID, ...options }] as const,
  );
  return page.frameLocator(`#${id} iframe`).locator('body');
}

/** Waits until the stand-in has got a request for `route`. */
export async function received(standIn: StandIn, route: string): Promise<void> {
  await expect.poll(() => standIn.requests).toContain(route);
}

// WebKit partitions cookies from macOS 26 (Darwin 25) on. Playwright's Linux build of it does not,
// and keeps no cookie that a frame of another site sets. Playwright's own tests expect both, see
// its browsercontext-cookies-third-party.spec.ts.
export const webkitWithoutPartitions =
  process.platform !== 'darwin' || Number(release().split('.')[0]) < 25;
