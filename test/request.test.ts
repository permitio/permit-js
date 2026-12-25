import { describe, expect, test, vi } from 'vitest';

import { type JsonAnswer, type JsonRequest, postJson } from '#src/request';
import { answerRequests, sentRequests, useNetwork } from '#test/support/network';
import { PAGE_URL, pass, settle, usePage } from '#test/support/page';

const URL_OF_ROUTE = 'https://api.example.com/login';
const REQUEST: JsonRequest = { url: URL_OF_ROUTE, body: { tenant: 'acme' } };
const JSON_HEADERS = { accept: 'application/json', 'content-type': 'application/json' };

/** Calls postJson() and keeps how it settled. Undefined while it runs. */
function start(request: JsonRequest = REQUEST) {
  const call: { answer?: JsonAnswer; error?: unknown } = {};
  void postJson(request).then(
    (answer) => {
      call.answer = answer;
    },
    (error: unknown) => {
      call.error = error;
    },
  );
  return call;
}

/** The body of an answer that starts, and then ends as `end` says or never. */
function openBody(end?: (body: ReadableStreamDefaultController) => void): ReadableStream {
  return new ReadableStream({
    start(body) {
      body.enqueue(new TextEncoder().encode('{"url":'));
      end?.(body);
    },
  });
}

function signalOfRequest(): AbortSignal {
  const signal = vi.mocked(fetch).mock.calls[0]?.[1]?.signal;
  if (!signal) throw new Error('The request has no signal');
  return signal;
}

function answerAfter(ms: number, response: Response): void {
  answerRequests(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve, ms, response);
      }),
  );
}

const never = () => new Promise<Response>(() => {});

usePage();
useNetwork();

describe('what is sent', () => {
  test('one POST with JSON and cookies', async () => {
    answerRequests(() => Response.json({}));

    await postJson(REQUEST);

    expect(sentRequests()).toEqual([
      {
        url: URL_OF_ROUTE,
        method: 'POST',
        credentials: 'include',
        redirect: 'follow',
        headers: JSON_HEADERS,
        body: '{"tenant":"acme"}',
      },
    ]);
  });

  test('the headers of the caller, which replace a default in any letter case', async () => {
    answerRequests(() => Response.json({}));

    await postJson({ ...REQUEST, headers: { 'X-Auth': 'HEADER', ACCEPT: 'text/plain' } });

    expect(sentRequests()[0]?.headers).toEqual({
      ...JSON_HEADERS,
      accept: 'text/plain',
      'x-auth': 'HEADER',
    });
  });

  test('a request that refuses redirects', async () => {
    answerRequests(() => Response.json({}));

    await postJson({ ...REQUEST, redirect: 'error' });

    expect(sentRequests()[0]?.redirect).toBe('error');
  });

  test('a path goes to the page', async () => {
    answerRequests(() => Response.json({}));

    await postJson({ ...REQUEST, url: '/login' });

    expect(sentRequests()[0]?.url).toBe(`${PAGE_URL}login`);
  });

  test.each([429, 500, 503])('a request answered %i is not sent again', async (status) => {
    answerRequests(() => Response.json({}, { status, headers: { 'retry-after': '0' } }));

    await postJson(REQUEST);
    await pass(60_000);

    expect(sentRequests()).toHaveLength(1);
  });
});

describe('the answer', () => {
  test.each([
    { name: 'JSON', response: Response.json({ url: 'x' }), body: { url: 'x' } },
    { name: 'JSON null', response: Response.json(null), body: null },
    { name: 'no body', response: new Response(null, { status: 204 }), body: undefined },
    { name: 'a page', response: new Response('<html>'), body: undefined },
    {
      name: 'an error with JSON',
      response: Response.json({ detail: 'x' }, { status: 403 }),
      body: { detail: 'x' },
    },
    {
      name: 'an error with a page',
      response: new Response('<html>', { status: 502 }),
      body: undefined,
    },
  ])('$name', async ({ response, body }) => {
    answerRequests(() => response);

    await expect(postJson(REQUEST)).resolves.toStrictEqual({
      ok: response.ok,
      status: response.status,
      body,
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  test('an error answer whose body stalls is given without it after 2 seconds', async () => {
    vi.spyOn(globalThis, 'fetch');
    answerRequests(() => new Response(openBody(), { status: 403 }));

    const call = start();
    await pass(1999);
    expect(call).toEqual({});
    await pass(1);

    expect(call.answer).toStrictEqual({ ok: false, status: 403, body: undefined });
    expect(signalOfRequest().aborted).toBe(true);
  });

  test('an error answer whose body stalls is given when the 10 seconds end', async () => {
    answerAfter(9000, new Response(openBody(), { status: 403 }));

    const call = start();
    await pass(9999);
    expect(call).toEqual({});
    await pass(1);

    expect(call.answer).toStrictEqual({ ok: false, status: 403, body: undefined });
  });

  test('an error answer whose body breaks off is given without it', async () => {
    const body = openBody((stream) => stream.error(new TypeError('network error')));
    answerRequests(() => new Response(body, { status: 500 }));

    await expect(postJson(REQUEST)).resolves.toStrictEqual({
      ok: false,
      status: 500,
      body: undefined,
    });
  });
});

describe('no answer', () => {
  test('a request that fails rejects with REQUEST_FAILED', async () => {
    await expect(postJson(REQUEST)).rejects.toMatchObject({
      name: 'ElementsError',
      code: 'REQUEST_FAILED',
      status: undefined,
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  test('the error does not quote a header that the browser refuses', async () => {
    const call = start({ ...REQUEST, headers: { 'X-Auth': 'CREDENTIAL\n!' } });
    await settle();

    expect(call.error).toMatchObject({ code: 'REQUEST_FAILED' });
    expect(call.error).not.toHaveProperty('cause');
    expect(String(call.error)).not.toContain('CREDENTIAL');
    expect(sentRequests()).toEqual([]);
  });

  test('a successful answer whose body breaks off rejects with REQUEST_FAILED', async () => {
    const body = openBody((stream) => stream.error(new TypeError('network error')));
    answerRequests(() => new Response(body));

    await expect(postJson(REQUEST)).rejects.toMatchObject({ code: 'REQUEST_FAILED' });
  });

  test('a request without an answer is aborted after 10 seconds', async () => {
    vi.spyOn(globalThis, 'fetch');
    answerRequests(never);

    const call = start();
    await pass(9999);
    expect(call).toEqual({});
    expect(signalOfRequest().aborted).toBe(false);
    await pass(1);

    expect(call.error).toMatchObject({ code: 'TIMEOUT', status: undefined });
    expect(signalOfRequest().aborted).toBe(true);
  });

  test('a fetch that rejects when it is aborted gives TIMEOUT too', async () => {
    vi.stubGlobal(
      'fetch',
      (_url: string, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        }),
    );

    const call = start();
    await pass(10_000);

    expect(call.error).toMatchObject({ code: 'TIMEOUT' });
  });

  test('the body of a successful answer has what is left of the 10 seconds', async () => {
    answerAfter(6000, new Response(openBody()));

    const call = start();
    await pass(9999);
    expect(call).toEqual({});
    await pass(1);

    expect(call.error).toMatchObject({ code: 'TIMEOUT' });
  });
});
