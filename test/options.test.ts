import { describe, expect, test } from 'vitest';

import { ElementsError } from '#src/errors';
import { checkApprove, checkElement, checkLogin, checkLogout } from '#src/options';
import { LoginMethod } from '#src/types';
import { DASHED_ENV_ID, ENV_ID } from '#test/support/page';

type Options = Record<string, unknown>;
type Check = (options: unknown) => unknown;

interface Call {
  name: string;
  check: Check;
  required: Options;
  optional: Options;
}

const loginUrl = 'https://app.example.com/login';
const addresses = {
  permitApiUrl: 'https://api.example.com',
  embedUrl: 'https://embed.example.com',
};
const userJwt = 'JWT';
const token = 'TOKEN';
const headers = { 'X-Auth': 'HEADER' };

const LOGINS: Call[] = [
  {
    name: 'a login without a loginMethod',
    check: checkLogin,
    required: { loginUrl },
    optional: { tenant: 'acme', ...addresses },
  },
  {
    name: 'a cookie login',
    check: checkLogin,
    required: { loginMethod: 'cookie', loginUrl },
    optional: { tenant: 'acme', ...addresses },
  },
  {
    name: 'a bearer login',
    check: checkLogin,
    required: { loginMethod: 'bearer', loginUrl, token },
    optional: { tenant: 'acme', ...addresses },
  },
  {
    name: 'a header login',
    check: checkLogin,
    required: { loginMethod: 'header', loginUrl, headers },
    optional: { tenant: 'acme', ...addresses },
  },
  {
    name: 'a frontendOnly login',
    check: checkLogin,
    required: { loginMethod: 'frontendOnly', userJwt, envId: ENV_ID, tenant: 'acme' },
    optional: addresses,
  },
  {
    name: 'a supportsPrivateBrowser login with a token',
    check: checkLogin,
    required: { loginMethod: 'supportsPrivateBrowser', loginUrl },
    optional: { tenant: 'acme', token, ...addresses },
  },
  {
    name: 'a supportsPrivateBrowser login with headers',
    check: checkLogin,
    required: { loginMethod: 'supportsPrivateBrowser', loginUrl },
    optional: { tenant: 'acme', headers, ...addresses },
  },
];
const CALLS: Call[] = [
  ...LOGINS,
  {
    name: 'logout()',
    check: checkLogout,
    required: {},
    optional: { envId: ENV_ID, ...addresses },
  },
  {
    name: 'approve()',
    check: checkApprove,
    required: { inviteCode: 'code', email: 'a@example.com', token, envId: ENV_ID },
    optional: addresses,
  },
  {
    name: 'an element',
    check: checkElement,
    required: { element: 'user-management_1', envId: ENV_ID },
    optional: {
      darkMode: true,
      tenantKey: 'acme',
      resourceKey: 'folder',
      resourceInstanceKey: 'folder:1',
      ...addresses,
    },
  },
];

/** The error that `check` throws for `options`. Fails the test when it throws none, or another. */
function refusal(check: Check, options: unknown): string {
  try {
    check(options);
  } catch (error) {
    expect(error).toBeInstanceOf(ElementsError);
    expect(error).toMatchObject({ code: 'INVALID_OPTIONS', status: undefined });
    return (error as ElementsError).message;
  }
  throw new Error('The options were accepted');
}

describe.each(CALLS)('$name', ({ check, required, optional }) => {
  const all = { ...required, ...optional };

  test('takes all its options', () => {
    expect(check(all)).toEqual({ ...all, loginMethod: loginMethodOf(check, all) });
  });

  test('takes its required options alone', () => {
    expect(check(required)).toEqual({ ...required, loginMethod: loginMethodOf(check, required) });
  });

  test('takes undefined for an option that is left out', () => {
    const others = Object.keys({ ...EVERY_LOGIN_OPTION, ...optional, ...REMOVED });
    const unset = Object.fromEntries(others.map((name) => [name, undefined]));

    expect(check({ ...unset, ...required })).toMatchObject(required);
  });

  test('takes options that the object inherits, such as the getters of a class', () => {
    const inherited = Object.create(all) as unknown;

    expect(check(inherited)).toEqual({ ...all, loginMethod: loginMethodOf(check, all) });
  });

  test.each(['permitApiURL', 'onClick', 'toString'])('refuses the unknown option %s', (name) => {
    expect(refusal(check, { ...all, [name]: 'VALUE' })).toMatch(
      new RegExp(`^${name} is not an option of [^V]+\\.$`, 'u'),
    );
    expect(check({ ...all, [name]: undefined })).toEqual(check(all));
  });

  test('gives a copy', () => {
    const options = structuredClone(all);
    const checked = check(options);
    for (const value of Object.values(options)) {
      if (typeof value === 'object') Object.assign(value ?? {}, { 'X-Auth': 'OTHER' });
    }

    expect(checked).toEqual({ ...all, loginMethod: loginMethodOf(check, all) });
  });

  test.each(Object.keys(all))('names a malformed %s, without its value', (name) => {
    for (const value of ['', null, 5, [], new Map(), '\uD800SECRET']) {
      const message = refusal(check, { ...all, [name]: value });
      expect(message).toContain(name);
      expect(message).not.toContain('SECRET');
    }
  });

  const requiredNames = Object.keys(required).filter((name) => name !== 'loginMethod');
  if (requiredNames.length > 0) {
    test.each(requiredNames)('needs %s', (name) => {
      expect(refusal(check, { ...all, [name]: undefined })).toContain(name);
    });
  }

  test.each([null, 5, true, 'text', () => {}])('refuses %j as its options', (options) => {
    expect(refusal(check, options)).not.toBe('');
  });
});

/** Only checkLogin() adds an option that was left out. */
function loginMethodOf(check: Check, options: Options): unknown {
  return check === checkLogin ? (options['loginMethod'] ?? 'cookie') : undefined;
}

const EVERY_LOGIN_OPTION: Options = {
  loginUrl,
  tenant: 'acme',
  token,
  headers,
  userJwt,
  envId: ENV_ID,
  ...addresses,
};
const REMOVED = {
  userKeyClaim: undefined,
  elementIframeUrl: undefined,
  trustedOrigins: undefined,
  user_key_claim: undefined,
  attributes: undefined,
};

describe('login methods', () => {
  test('without options a login needs them', () => {
    expect(refusal(checkLogin, undefined)).not.toBe('');
  });

  test.each(['basic', '', null, 5, 'toString', 'Cookie'])('%j is none', (loginMethod) => {
    expect(refusal(checkLogin, { ...EVERY_LOGIN_OPTION, loginMethod })).toContain('loginMethod');
  });

  const wrong = LOGINS.flatMap(({ name, required, optional }) =>
    Object.keys(EVERY_LOGIN_OPTION)
      .filter((option) => !(option in required || option in optional))
      .filter((option) => !(name.includes('Private') && ['token', 'headers'].includes(option)))
      .map((option) => ({ name, option, required })),
  );

  test.each(wrong)('$name refuses $option, which it would not use', ({ option, required }) => {
    const message = refusal(checkLogin, { ...required, [option]: EVERY_LOGIN_OPTION[option] });

    expect(message).toContain(option);
    expect(message).not.toMatch(/JWT$|TOKEN|HEADER/u);
  });

  test('a supportsPrivateBrowser login refuses a token together with headers', () => {
    const loginMethod = LoginMethod.supportsPrivateBrowser;

    expect(refusal(checkLogin, { loginMethod, loginUrl, token, headers })).toMatch(
      /token.*headers/u,
    );
  });
});

describe('removed options', () => {
  test.each([
    ['userKeyClaim', 'sub', 'A8'],
    ['elementIframeUrl', 'https://embed.permit.io/members', 'A6'],
    ['trustedOrigins', [], 'A7'],
  ])('a login with %s is sent to the migration guide', (name, value, id) => {
    for (const { required } of LOGINS) {
      const message = refusal(checkLogin, { ...required, [name]: value });
      expect(message).toContain(`${name} was removed`);
      expect(message).toMatch(new RegExp(String.raw`\b${id} in MIGRATION\.md`, 'u'));
    }
  });

  test.each([
    ['user_key_claim', 'sub', 'A8'],
    ['attributes', {}, 'A8'],
  ])('approve() with %s is sent to the migration guide', (name, value, id) => {
    const options = { inviteCode: 'c', email: 'a@example.com', token, envId: ENV_ID };
    const message = refusal(checkApprove, { ...options, [name]: value });

    expect(message).toContain(`${name} was removed`);
    expect(message).toMatch(new RegExp(String.raw`\b${id} in MIGRATION\.md`, 'u'));
  });

  test.each(['https://app.example.com/logout', '', new URL('https://app.example.com/logout')])(
    'logout() with the address %j is sent to the migration guide',
    (address) => {
      expect(refusal(checkLogout, address)).toMatch(/envId.*A5 in MIGRATION\.md/u);
    },
  );

  test('a removed option is named before one that is missing', () => {
    expect(refusal(checkLogin, { trustedOrigins: [] })).toContain('trustedOrigins');
  });
});

describe('envId', () => {
  const base = {
    login: { loginMethod: 'frontendOnly', userJwt, tenant: 'acme' },
    approve: { inviteCode: 'c', email: 'a@example.com', token },
  };
  const calls: { name: string; check: Check; options: Options }[] = [
    { name: 'login()', check: checkLogin, options: base.login },
    { name: 'logout()', check: checkLogout, options: {} },
    { name: 'approve()', check: checkApprove, options: base.approve },
    { name: 'an element', check: checkElement, options: { element: 'members' } },
  ];

  test.each(calls)('$name gives it as 32 lower-case hex digits', ({ check, options }) => {
    expect(check({ ...options, envId: DASHED_ENV_ID })).toMatchObject({ envId: ENV_ID });
  });

  test.each(calls)('$name says where to find it when it gets a key', ({ check, options }) => {
    expect(refusal(check, { ...options, envId: 'production' })).toMatch(/not its key.*Generate/u);
  });
});

describe('addresses', () => {
  test.each(['/login', 'login', '?a=1', '//app.example.com/login', 'http://localhost:4000/login'])(
    'the loginUrl %s is accepted as it is',
    (address) => {
      expect(checkLogin({ loginUrl: address })).toMatchObject({ loginUrl: address });
    },
  );

  test.each([
    // oxlint-disable-next-line no-script-url -- It must be refused.
    'javascript:alert(1)',
    ' java\nscript:alert(1)',
    'data:text/html,x',
    'blob:https://app.example.com/x',
    'ftp://app.example.com/login',
    'https://',
    'https://user:SECRET@app.example.com/login',
    'https://:SECRET@app.example.com/login',
    'https://user@app.example.com/login',
  ])('the loginUrl %j is refused by every method', (address) => {
    for (const { required } of LOGINS.filter((login) => 'loginUrl' in login.required)) {
      expect(refusal(checkLogin, { ...required, loginUrl: address })).toContain('loginUrl');
    }
  });

  test.each(['https://a.example/login?tenant=x', '/login?a=1&%74enant=', '/login?tenant#x'])(
    'a cookie login refuses a tenant next to the one of the loginUrl %s',
    (address) => {
      expect(refusal(checkLogin, { loginUrl: address, tenant: 'acme' })).toContain('tenant');
      expect(checkLogin({ loginUrl: address })).toMatchObject({ loginUrl: address });
    },
  );

  test('a loginUrl without a tenant parameter goes with a tenant', () => {
    const options = { loginUrl: '/tenant?subtenant=x&q=tenant#tenant=y', tenant: 'acme' };

    expect(checkLogin(options)).toMatchObject(options);
  });

  test('a method that posts the tenant leaves that of its loginUrl alone', () => {
    const options = { loginMethod: 'bearer', loginUrl: '/login?tenant=x', token, tenant: 'acme' };

    expect(checkLogin(options)).toEqual(options);
  });

  const withAddress = CALLS.flatMap(({ name, check, required }) =>
    Object.keys(addresses).map((option) => ({ name, option, check, required })),
  );

  test.each(withAddress)('$name refuses a malformed $option', ({ option, check, required }) => {
    for (const address of ['api.example.com', 'ftp://api.example.com', 'https://a.example/?x=1']) {
      expect(refusal(check, { ...required, [option]: address })).toContain(option);
    }
  });

  test('a permitApiUrl can be a path', () => {
    const options = { envId: ENV_ID, permitApiUrl: '/permit-api' };

    expect(checkLogout(options)).toEqual(options);
  });

  describe.each(LOGINS)('$name', ({ required }) => {
    const { permitApiUrl, embedUrl } = addresses;

    test.each([
      { permitApiUrl },
      { embedUrl },
      { permitApiUrl: 'https://api.permit.io', embedUrl },
      { permitApiUrl: '/permit-api', embedUrl },
    ])('refuses one address of the cloud with one of another deployment: %j', (given) => {
      expect(refusal(checkLogin, { ...required, ...given })).toMatch(/C3 .*C5/u);
    });

    test.each([
      { permitApiUrl: '/permit-api' },
      { permitApiUrl: 'https://api.permit.io/' },
      { embedUrl: 'https://embed.permit.io' },
      // A server that forwards to the cloud.
      { permitApiUrl, embedUrl: 'https://embed.permit.io' },
      { permitApiUrl: 'http://localhost:8000', embedUrl: 'http://localhost:3000/embed' },
    ])('takes %j', (given) => {
      expect(checkLogin({ ...required, ...given })).toMatchObject(given);
    });

    test('names a misspelled address, which leaves the other one alone', () => {
      const given = { permitApiURL: permitApiUrl, embedUrl };

      expect(refusal(checkLogin, { ...required, ...given })).toMatch(/^permitApiURL is not/u);
    });
  });

  test.each(CALLS.filter(({ check }) => check !== checkLogin))(
    '$name takes one address alone, as the last login can name the other',
    ({ check, required }) => {
      for (const [option, address] of Object.entries(addresses)) {
        expect(check({ ...required, [option]: address })).toMatchObject({ [option]: address });
      }
    },
  );
});

describe('headers and tokens', () => {
  const login = (given: unknown) => ({ loginMethod: 'header', loginUrl, headers: given });

  test.each([
    { name: 'a plain object', given: { 'X-A': '1', 'x-b': '' }, sent: { 'X-A': '1', 'x-b': '' } },
    { name: 'no headers', given: {}, sent: {} },
    { name: 'an undefined value', given: { 'X-A': '1', 'X-B': undefined }, sent: { 'X-A': '1' } },
    { name: 'a Headers object', given: new Headers({ 'X-A': '1' }), sent: { 'x-a': '1' } },
  ])('$name', ({ given, sent }) => {
    expect(checkLogin(login(given))).toStrictEqual({
      ...login(sent),
      tenant: undefined,
      permitApiUrl: undefined,
      embedUrl: undefined,
    });
  });

  test.each([
    { name: 'a name in two spellings', given: { 'X-Auth': 'SECRET', 'x-auth': 'SECRET' } },
    { name: 'a null value', given: { 'X-Auth': null } },
    { name: 'a number', given: { 'X-Auth': 5 } },
    { name: 'a list of values', given: { 'X-Auth': ['SECRET'] } },
    { name: 'a name that is no header name', given: { 'X Auth': 'SECRET' } },
    { name: 'a value with a line break', given: { 'X-Auth': 'SECRET\nX-B: 1' } },
    { name: 'a value that is no Latin-1 text', given: { 'X-Auth': 'SECRET\u{1F511}' } },
    { name: 'a Map', given: new Map([['X-Auth', 'SECRET']]) },
    { name: 'a list of pairs', given: [['X-Auth', 'SECRET']] },
    { name: 'a list of texts', given: ['SECRET'] },
  ])('$name is refused, without the value in the text', ({ given }) => {
    const message = refusal(checkLogin, login(given));

    expect(message).toContain('headers');
    expect(message).not.toContain('SECRET');
  });

  test.each<{ name: string; check: Check; options: Options }>([
    { name: 'bearer', check: checkLogin, options: { loginMethod: 'bearer', loginUrl } },
    {
      name: 'supportsPrivateBrowser',
      check: checkLogin,
      options: { loginMethod: 'supportsPrivateBrowser', loginUrl },
    },
    {
      name: 'approve()',
      check: checkApprove,
      options: { inviteCode: 'c', email: 'a@example.com', envId: ENV_ID },
    },
  ])('$name refuses a token that a header can not carry', ({ check, options }) => {
    const message = refusal(check, { ...options, token: 'SECRET\nX-B: 1' });

    expect(message).toContain('token');
    expect(message).not.toContain('SECRET');
  });
});

describe('approve() and elements', () => {
  const approve = { inviteCode: 'c', email: 'a@example.com', token, envId: ENV_ID };

  test.each(['.', '..'])('the invite code %s is refused: it would change the path', (code) => {
    expect(refusal(checkApprove, { ...approve, inviteCode: code })).toContain('inviteCode');
  });

  test('another invite code is left as it is', () => {
    expect(checkApprove({ ...approve, inviteCode: '../x?y#z' })).toMatchObject({
      inviteCode: '../x?y#z',
    });
  });

  test.each(['a/b', '..', 'members?x=1', 'members#x', 'a b', '%2e', 'members\n', 'é'])(
    'the element %j is refused',
    (element) => {
      expect(refusal(checkElement, { element, envId: ENV_ID })).toContain('element');
    },
  );

  test('darkMode can be false', () => {
    const options = { element: 'audit-logs', envId: ENV_ID, darkMode: false };

    expect(checkElement(options)).toEqual(options);
  });

  test('darkMode is no text', () => {
    expect(refusal(checkElement, { element: 'a', envId: ENV_ID, darkMode: 'true' })).toContain(
      'darkMode',
    );
  });
});

test('logout() takes no options for the session of the page', () => {
  expect(checkLogout(undefined)).toEqual({});
});

test('logout() as a click handler is refused: it gets the event as its options', () => {
  // In a browser each event has this property of its own. In Node.js it doesn't.
  const isTrusted = { value: true, enumerable: true };
  const event = Object.defineProperty(new Event('click'), 'isTrusted', isTrusted);

  expect(refusal(checkLogout, event)).toContain('logout()');
});
