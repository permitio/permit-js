import { beforeEach, describe, expect, test, vi } from 'vitest';

import { approve } from '#src/approve';
import { ApproveError } from '#src/errors';
import { createPageState, type PageState } from '#src/session';
import type { ApproveOptions } from '#src/types';
import { answerRequests, sentRequests, useNetwork } from '#test/support/network';
import {
  DASHED_ENV_ID,
  EMBED_ORIGIN,
  ENV_ID,
  ENV_ORIGIN,
  pass,
  settle,
  usePage,
} from '#test/support/page';

const INVITE: ApproveOptions = {
  inviteCode: 'invite-1',
  email: 'invitee@example.com',
  token: 'CREDENTIAL',
  envId: ENV_ID,
};
const PATH = `/v2/auth/${ENV_ID}/user_invites/invite-1/approve`;
const USER = {
  id: '497f6eca-6276-4993-bfeb-53cbbbba6f08',
  key: 'user-1',
  email: 'invitee@example.com',
  roles: [{ role: 'viewer', tenant: 'acme' }],
};

let page: PageState;

/** What approve() rejects with. */
async function failure(options: ApproveOptions = INVITE): Promise<unknown> {
  return approve(page, options).then(
    () => expect.unreachable('approve() resolved'),
    (error: unknown) => error,
  );
}

function expectApproveError(error: unknown, fields: Record<string, unknown>): void {
  expect(error).toBeInstanceOf(ApproveError);
  // Every field of the error, so that none can hold the request.
  const { message, ...own } = fields;
  expect({ ...(error as ApproveError) }).toEqual({ name: 'ApproveError', ...own });
  expect(error).toHaveProperty('message', message);
  expect(error).not.toHaveProperty('cause');
}

usePage();
useNetwork();
beforeEach(() => {
  page = createPageState(vi.fn());
});

describe('the request', () => {
  beforeEach(() => {
    answerRequests(() => Response.json(USER));
  });

  test('is one POST as the invited user', async () => {
    await expect(approve(page, INVITE)).resolves.toEqual(USER);

    expect(sentRequests()).toEqual([
      {
        url: `${ENV_ORIGIN}${PATH}`,
        method: 'POST',
        credentials: 'include',
        redirect: 'error',
        headers: {
          accept: 'application/json',
          authorization: 'Bearer CREDENTIAL',
          'content-type': 'application/json',
        },
        body: '{"email":"invitee@example.com"}',
      },
    ]);
  });

  test('takes an envId with dashes', async () => {
    await approve(page, { ...INVITE, envId: DASHED_ENV_ID });

    expect(sentRequests()[0]?.url).toBe(`${ENV_ORIGIN}${PATH}`);
  });

  test('has the invite code as one part of its path', async () => {
    await approve(page, { ...INVITE, inviteCode: '../a?b#c' });

    expect(sentRequests()[0]?.url).toBe(
      `${ENV_ORIGIN}/v2/auth/${ENV_ID}/user_invites/..%2Fa%3Fb%23c/approve`,
    );
  });

  test.each<{ name: string; given?: string; login?: string; origin: string }>([
    {
      name: 'the deployment of the last login',
      login: 'https://api.example.com',
      origin: `https://${ENV_ID}.embed.api.example.com`,
    },
    {
      name: 'the deployment that the call names',
      given: 'http://localhost:8000/',
      login: 'https://api.example.com',
      origin: 'http://localhost:8000',
    },
    {
      name: "the cloud for a path on the page's origin",
      given: '/permit-api',
      origin: ENV_ORIGIN,
    },
  ])('goes to $name', async ({ given, login, origin }) => {
    page.setDeployment({ permitApiUrl: login });

    await approve(page, { ...INVITE, permitApiUrl: given });
    expect(sentRequests()[0]?.url).toBe(`${origin}${PATH}`);
  });

  test('refuses half a deployment before it sends the JWT', async () => {
    const error = await failure({ ...INVITE, embedUrl: 'https://embed.example.com' });
    expect(error).toMatchObject({ code: 'INVALID_OPTIONS' });
    expect(sentRequests()).toEqual([]);
  });

  test('takes an embedUrl next to the permitApiUrl of the last login', async () => {
    page.setDeployment({ permitApiUrl: 'https://api.example.com' });

    await approve(page, { ...INVITE, embedUrl: 'https://embed.example.com' });
    expect(sentRequests()[0]?.url).toBe(`https://${ENV_ID}.embed.api.example.com${PATH}`);
  });

  test("sends no JWT to the cloud for an API on the page's site that the login gave", async () => {
    const permitApiUrl = 'https://app.example.com/permit';
    page.setDeployment({ permitApiUrl, embedUrl: 'https://embed.example.com' });

    await approve(page, { ...INVITE, permitApiUrl });
    expect(sentRequests()[0]?.url).toBe(`https://${ENV_ID}.embed.app.example.com${PATH}`);
  });

  test('takes no embedUrl of a login that went to another API', async () => {
    page.setDeployment({ permitApiUrl: 'https://proxy.example.com', embedUrl: EMBED_ORIGIN });

    await approve(page, { ...INVITE, permitApiUrl: 'https://api.example.com' });
    expect(sentRequests()[0]?.url).toBe(`https://${ENV_ID}.embed.api.example.com${PATH}`);
  });

  test('does not wait for a login, and leaves the elements in the page', async () => {
    void page.logIn(() => new Promise(() => {}));
    const remove = vi.fn();
    page.track(remove);

    await expect(approve(page, INVITE)).resolves.toEqual(USER);
    expect(remove).not.toHaveBeenCalled();
  });

  test('is not sent with invalid options', async () => {
    const error = await failure({ ...INVITE, envId: 'production' });

    expect(error).toMatchObject({ name: 'ElementsError', code: 'INVALID_OPTIONS' });
    expect(error).not.toBeInstanceOf(ApproveError);
    expect(sentRequests()).toEqual([]);
  });
});

describe('a refusal', () => {
  const text = 'User invite invite-1 is already approved';
  const list = [{ loc: ['body', 'email'], msg: 'value is not a valid email address' }];
  const generic = 'The approval failed with status 400.';

  test.each<{ name: string; body: unknown; detail: unknown; message: string }>([
    { name: 'a detail', body: { detail: text }, detail: text, message: text },
    { name: 'a message', body: { title: 'x', message: text }, detail: text, message: text },
    { name: 'both', body: { detail: text, message: 'x' }, detail: text, message: text },
    { name: 'a detail that is a list', body: { detail: list }, detail: list, message: generic },
    { name: 'a detail of null', body: { detail: null }, detail: undefined, message: generic },
    { name: 'an empty detail', body: { detail: '' }, detail: '', message: generic },
    {
      name: 'a message that is no text',
      body: { message: 5 },
      detail: undefined,
      message: generic,
    },
    { name: 'neither', body: { error: 'x' }, detail: undefined, message: generic },
    { name: 'a list', body: [text], detail: undefined, message: generic },
    { name: 'null', body: null, detail: undefined, message: generic },
    { name: 'a text', body: text, detail: undefined, message: generic },
  ])('with $name', async ({ body, detail, message }) => {
    answerRequests(() => Response.json(body, { status: 400 }));

    expectApproveError(await failure(), { code: 'APPROVE_REFUSED', status: 400, detail, message });
  });

  test.each([401, 403, 404, 422, 500, 503])('keeps its status %i', async (status) => {
    answerRequests(() => new Response('<html>', { status }));

    expect(await failure()).toMatchObject({ code: 'APPROVE_REFUSED', status });
  });
});

describe('a success', () => {
  test.each<{ name: string; response: () => Response; status: number }>([
    { name: 'no user', response: () => Response.json({}), status: 200 },
    { name: 'no key', response: () => Response.json({ id: 'x' }), status: 200 },
    { name: 'no id', response: () => Response.json({ key: 'x' }), status: 200 },
    { name: 'an id of null', response: () => Response.json({ id: null, key: 'x' }), status: 200 },
    { name: 'a key of 1', response: () => Response.json({ id: 'x', key: 1 }), status: 200 },
    { name: 'null', response: () => Response.json(null), status: 200 },
    { name: 'a page', response: () => new Response('<html>'), status: 200 },
    { name: 'no body', response: () => new Response(null, { status: 204 }), status: 204 },
  ])('with $name is no answer to rely on', async ({ response, status }) => {
    answerRequests(response);

    expectApproveError(await failure(), {
      code: 'INVALID_RESPONSE',
      status,
      detail: undefined,
      message: "Permit's answer has no user. The invitation may have been approved.",
    });
  });
});

describe('no answer', () => {
  test('a request that fails gives REQUEST_FAILED', async () => {
    expectApproveError(await failure(), {
      code: 'REQUEST_FAILED',
      status: undefined,
      detail: undefined,
      message: expect.stringContaining('no answer'),
    });
  });

  test('a request that takes 10 seconds gives TIMEOUT', async () => {
    answerRequests(() => new Promise(() => {}));
    const failed = failure();
    await settle();
    await pass(10_000);

    expectApproveError(await failed, {
      code: 'TIMEOUT',
      status: undefined,
      detail: undefined,
      message: expect.stringContaining('10 seconds'),
    });
  });
});
