import { describe, expect, test, vi } from 'vitest';

import {
  envIdHex,
  environmentOf,
  environmentOrigin,
  loginAddressOrigin,
  mayRefuse,
  maySucceed,
  readDeployment,
} from '#src/deployment';
import {
  DASHED_ENV_ID,
  EMBED_ORIGIN,
  ENV_ID,
  ENV_ORIGIN,
  OTHER_ENV_ID,
  OTHER_ENV_ORIGIN,
  PAGE_URL,
  usePage,
} from '#test/support/page';

const CLOUD = readDeployment({});
const LOCAL = readDeployment({ permitApiUrl: 'http://localhost:8000' });
const STAGING = readDeployment({
  permitApiUrl: 'https://permit.example.com',
  embedUrl: 'https://elements.example.com',
});
const STAGING_ENV_ORIGIN = `https://${ENV_ID}.embed.permit.example.com`;

describe('readDeployment', () => {
  test.each([{}, { permitApiUrl: undefined, embedUrl: undefined }])(
    "%o is Permit's cloud",
    (given) => {
      expect(readDeployment(given)).toStrictEqual({
        apiBase: 'https://api.permit.io',
        apiOrigin: 'https://api.permit.io',
        embedUrl: EMBED_ORIGIN,
        embedOrigin: EMBED_ORIGIN,
      });
    },
  );

  test.each([
    ['https://api.example.com', 'https://api.example.com', 'https://api.example.com'],
    ['https://api.example.com/', 'https://api.example.com', 'https://api.example.com'],
    ['HTTPS://API.example.com:443', 'https://api.example.com', 'https://api.example.com'],
    ['http://localhost:8000', 'http://localhost:8000', 'http://localhost:8000'],
    ['https://example.com/permit/', 'https://example.com/permit', 'https://example.com'],
    ['https://example.com/permit//', 'https://example.com/permit/', 'https://example.com'],
  ])('the address %s sends to %s on %s', (address, base, origin) => {
    expect(readDeployment({ permitApiUrl: address })).toMatchObject({
      apiBase: base,
      apiOrigin: origin,
      embedUrl: EMBED_ORIGIN,
    });
    expect(readDeployment({ embedUrl: address })).toMatchObject({
      apiOrigin: 'https://api.permit.io',
      embedUrl: base,
      embedOrigin: origin,
    });
  });

  const NOT_ADDRESSES = [
    '',
    'api.example.com',
    'https://',
    'ftp://api.example.com',
    // oxlint-disable-next-line no-script-url -- It must be refused.
    'javascript:alert(1)',
    'blob:https://api.example.com/x',
    'https://api.example.com/?x=1',
    'https://api.example.com/?',
    'https://api.example.com/#x',
    'https://user:PASSWORD@api.example.com',
    '//api.example.com',
    '//',
    String.raw`/\api.example.com`,
    '/\t/api.example.com',
    '/permit-api?x=1',
    '/permit-api#x',
  ];

  test.each(NOT_ADDRESSES)('%j is no permitApiUrl', (permitApiUrl) => {
    expect(() => readDeployment({ permitApiUrl })).toThrow(
      expect.objectContaining({
        code: 'INVALID_OPTIONS',
        message: expect.stringMatching(/^permitApiUrl must be (?!.*PASSWORD)/u),
      }),
    );
  });

  test('the text for a path without its first slash says that it needs one', () => {
    expect(() => readDeployment({ permitApiUrl: 'permit-api' })).toThrow('that starts with /');
  });

  test.each([...NOT_ADDRESSES, '/embed'])('%j is no embedUrl', (embedUrl) => {
    expect(() => readDeployment({ embedUrl })).toThrow(
      expect.objectContaining({
        code: 'INVALID_OPTIONS',
        message: expect.stringMatching(/^embedUrl must be (?!.*PASSWORD)/u),
      }),
    );
  });

  test("a path is Permit's cloud where there is no page", () => {
    expect(readDeployment({ permitApiUrl: '/permit-api' }).apiOrigin).toBe('https://api.permit.io');
  });
});

describe("a permitApiUrl that forwards to Permit's cloud", () => {
  usePage();

  test.each([
    ["on the page's own site", 'https://app.example.com/permit-api/', undefined],
    [
      "on the page's own site, with the embedUrl",
      'https://app.example.com/permit-api',
      EMBED_ORIGIN,
    ],
    ['on another host, with the embedUrl', 'https://proxy.example.com/permit-api', EMBED_ORIGIN],
    ['on another port, with the embedUrl', 'https://app.example.com:8443/x', `${EMBED_ORIGIN}/`],
  ])('can be a full address %s', (_name, permitApiUrl, embedUrl) => {
    const deployment = readDeployment({ permitApiUrl, embedUrl });

    expect(deployment).toStrictEqual({
      apiBase: permitApiUrl.replace(/\/$/u, ''),
      apiOrigin: 'https://api.permit.io',
      embedUrl: EMBED_ORIGIN,
      embedOrigin: EMBED_ORIGIN,
    });
    expect(maySucceed(deployment, ENV_ORIGIN)).toBe(true);
    expect(maySucceed(deployment, new URL(permitApiUrl).origin)).toBe(false);
  });

  test.each([
    ['on another host without the embedUrl', 'https://proxy.example.com/permit-api', undefined],
    [
      "on the page's own site, with its own embedUrl",
      'https://app.example.com/permit',
      'https://embed.example.com',
    ],
  ])('is not one %s', (_name, permitApiUrl, embedUrl) => {
    const { origin } = new URL(permitApiUrl);

    expect(readDeployment({ permitApiUrl, embedUrl }).apiOrigin).toBe(origin);
  });

  test.each([
    ['/', 'https://app.example.com'],
    ['/permit-api', 'https://app.example.com/permit-api'],
    ['/permit-api/', 'https://app.example.com/permit-api'],
  ])("as the path %s it is %s, and Permit's cloud answers", (permitApiUrl, apiBase) => {
    const deployment = readDeployment({ permitApiUrl });

    expect(deployment).toMatchObject({ apiBase, apiOrigin: 'https://api.permit.io' });
    expect(maySucceed(deployment, ENV_ORIGIN)).toBe(true);
    expect(maySucceed(deployment, new URL(PAGE_URL).origin)).toBe(false);
  });

  test('the path is on the origin of the page, whatever its base address', () => {
    vi.stubGlobal('document', { baseURI: 'https://cdn.example.net/app/' });

    expect(readDeployment({ permitApiUrl: '/permit-api' }).apiBase).toBe(
      'https://app.example.com/permit-api',
    );
  });
});

describe('envIdHex', () => {
  test.each([ENV_ID, ENV_ID.toUpperCase(), DASHED_ENV_ID])('%s is an environment id', (envId) => {
    expect(envIdHex(envId)).toBe(ENV_ID);
  });

  test.each([
    undefined,
    null,
    '',
    'production',
    ENV_ID.slice(1),
    `${ENV_ID}0`,
    `x${ENV_ID.slice(1)}`,
    ` ${ENV_ID}`,
    `${ENV_ID}\n`,
    `${ENV_ID}/x`,
    `${ENV_ID}.example.com`,
    [ENV_ID],
    { toString: () => ENV_ID },
    11_111_111_111,
  ])('%j is none', (envId) => {
    expect(envIdHex(envId)).toBeUndefined();
  });
});

describe('environmentOrigin and environmentOf', () => {
  test.each([
    [undefined, ENV_ORIGIN],
    ['/permit-api', ENV_ORIGIN],
    ['https://permit.example.com', STAGING_ENV_ORIGIN],
    ['http://api.example.com:8443/permit', `http://${ENV_ID}.embed.api.example.com:8443`],
    ['https://localhost.example.com', `https://${ENV_ID}.embed.localhost.example.com`],
    ['https://10.example.com', `https://${ENV_ID}.embed.10.example.com`],
    ['https://api.example.com.', `https://${ENV_ID}.embed.api.example.com.`],
    ['https://api.münchen.example', `https://${ENV_ID}.embed.api.xn--mnchen-3ya.example`],
  ])('with the permitApiUrl %s an environment is at %s', (permitApiUrl, origin) => {
    expect(environmentOrigin(readDeployment({ permitApiUrl }), ENV_ID)).toBe(origin);
    expect(environmentOf(origin)).toBe(ENV_ID);
  });

  test.each(['http://localhost:8000', 'http://127.0.0.1:8000', 'https://10.0.0.7', 'http://[::1]'])(
    'every environment of %s is at that origin, which names none',
    (permitApiUrl) => {
      const deployment = readDeployment({ permitApiUrl });

      expect(environmentOrigin(deployment, ENV_ID)).toBe(permitApiUrl);
      expect(environmentOrigin(deployment, OTHER_ENV_ID)).toBe(permitApiUrl);
      expect(environmentOf(permitApiUrl)).toBeUndefined();
    },
  );

  test.each([
    EMBED_ORIGIN,
    'https://api.permit.io',
    'https://production.embed.api.permit.io',
    `https://x${ENV_ID}.embed.api.permit.io`,
    `https://x.${ENV_ID}.embed.api.permit.io`,
    `https://${ENV_ID}.api.permit.io`,
    `https://${ENV_ID}.embedded.example.com`,
    'null',
    '',
  ])('%j names no environment', (origin) => {
    expect(environmentOf(origin)).toBeUndefined();
  });
});

describe('who may answer a login', () => {
  test.each([
    { name: 'the cloud', deployment: CLOUD, origins: [ENV_ORIGIN, OTHER_ENV_ORIGIN] },
    { name: 'staging', deployment: STAGING, origins: [STAGING_ENV_ORIGIN] },
    { name: 'localhost', deployment: LOCAL, origins: ['http://localhost:8000'] },
  ])('an environment origin of $name', ({ deployment, origins }) => {
    for (const origin of origins) {
      expect(maySucceed(deployment, origin)).toBe(true);
      expect(mayRefuse(deployment, origin)).toBe(true);
    }
  });

  test('the origin that serves the elements may only refuse', () => {
    for (const deployment of [CLOUD, STAGING, LOCAL]) {
      expect(maySucceed(deployment, deployment.embedOrigin)).toBe(false);
      expect(mayRefuse(deployment, deployment.embedOrigin)).toBe(true);
      expect(mayRefuse(deployment, deployment.embedOrigin, ENV_ORIGIN)).toBe(true);
      expect(maySucceed(deployment, deployment.embedOrigin, deployment.embedOrigin)).toBe(false);
      expect(mayRefuse(deployment, deployment.embedOrigin, deployment.embedOrigin)).toBe(true);
    }
  });

  test('with one origin asked, no other environment', () => {
    expect(maySucceed(CLOUD, ENV_ORIGIN, ENV_ORIGIN)).toBe(true);
    expect(mayRefuse(CLOUD, ENV_ORIGIN, ENV_ORIGIN)).toBe(true);
    expect(maySucceed(CLOUD, OTHER_ENV_ORIGIN, ENV_ORIGIN)).toBe(false);
    expect(mayRefuse(CLOUD, OTHER_ENV_ORIGIN, ENV_ORIGIN)).toBe(false);
    expect(maySucceed(CLOUD, ENV_ORIGIN, EMBED_ORIGIN)).toBe(false);
  });

  test.each([
    { name: 'the cloud', deployment: CLOUD },
    { name: 'staging', deployment: STAGING },
    { name: 'localhost', deployment: LOCAL },
  ])('nobody else for $name', ({ deployment }) => {
    const { apiOrigin } = deployment;
    const { host } = new URL(apiOrigin);
    const others = [
      'null',
      '',
      'https://evil.example',
      `https://${ENV_ID}.embed.evil.example`,
      `https://production.embed.${host}`,
      `https://.embed.${host}`,
      `https://${DASHED_ENV_ID.toLowerCase()}.embed.${host}`,
      `https://embed.${host}`,
      `https://undefined.embed.${host}`,
      `https://${ENV_ID}.embed.other.${host}`,
      `${apiOrigin}.evil.example`,
      deployment === CLOUD ? STAGING_ENV_ORIGIN : ENV_ORIGIN,
      deployment === LOCAL ? `http://${ENV_ID}.embed.localhost:8000` : apiOrigin,
    ];
    for (const origin of others) {
      expect(maySucceed(deployment, origin), origin).toBe(false);
      expect(mayRefuse(deployment, origin), origin).toBe(false);
    }
  });

  test('no origin that differs in one character', () => {
    const allowed: [typeof CLOUD, string][] = [
      [CLOUD, ENV_ORIGIN],
      [CLOUD, EMBED_ORIGIN],
      [STAGING, STAGING_ENV_ORIGIN],
      [LOCAL, 'http://localhost:8000'],
    ];
    for (const [deployment, origin] of allowed) {
      expect(mayRefuse(deployment, origin)).toBe(true);
      for (let at = 0; at <= origin.length; at += 1) {
        const before = origin.slice(0, at);
        const without = before + origin.slice(at + 1);
        const added = `${before}x${origin.slice(at)}`;
        const replaced = `${before}~${origin.slice(at + 1)}`;
        for (const other of [without, added, replaced]) {
          if (other !== origin) expect(mayRefuse(deployment, other), other).toBe(false);
        }
      }
    }
  });
});

describe('loginAddressOrigin', () => {
  test.each([
    { deployment: CLOUD, origin: ENV_ORIGIN },
    { deployment: STAGING, origin: STAGING_ENV_ORIGIN },
    { deployment: LOCAL, origin: 'http://localhost:8000' },
    { deployment: CLOUD, origin: EMBED_ORIGIN },
    { deployment: STAGING, origin: 'https://elements.example.com' },
  ])('an address on $origin is accepted', ({ deployment, origin }) => {
    expect(loginAddressOrigin(deployment, `${origin}/v2/auth/login?token=x#y`)).toBe(origin);
  });

  test('with one environment asked, no address of another one', () => {
    expect(loginAddressOrigin(CLOUD, ENV_ORIGIN, ENV_ORIGIN)).toBe(ENV_ORIGIN);
    expect(loginAddressOrigin(CLOUD, EMBED_ORIGIN, ENV_ORIGIN)).toBe(EMBED_ORIGIN);
    expect(loginAddressOrigin(CLOUD, OTHER_ENV_ORIGIN, ENV_ORIGIN)).toBeUndefined();
  });

  test.each([
    '',
    '/v2/auth/login',
    // oxlint-disable-next-line no-script-url -- It must be refused.
    'javascript:alert(1)',
    `blob:${ENV_ORIGIN}/x`,
    'https://elements.example.com/login',
    `${STAGING_ENV_ORIGIN}/login`,
    ENV_ORIGIN.replace('https:', 'http:'),
    `https://evil.example/?${ENV_ORIGIN}`,
    `${ENV_ORIGIN}@evil.example/`,
  ])('%j is refused', (address) => {
    expect(loginAddressOrigin(CLOUD, address)).toBeUndefined();
  });
});
