import { ElementsError } from '#src/errors';
import { ERROR_BODY_MS, REQUEST_MS } from '#src/limits';

export interface JsonRequest {
  readonly url: string;
  /** A value replaces the default of that name, whatever its letter case. */
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly body: unknown;
  /** `'error'` refuses redirects. Default: `'follow'`. */
  readonly redirect?: 'follow' | 'error' | undefined;
}

export interface JsonAnswer {
  readonly ok: boolean;
  readonly status: number;
  /** Undefined when the body is empty, is not JSON, or is that of an error and doesn't arrive. */
  readonly body: unknown;
}

const JSON_TYPE = 'application/json';

// Without the runtime's own error, which can quote a header's value.
function requestFailed(): never {
  throw new ElementsError(
    'REQUEST_FAILED',
    'The request got no answer. The network, CORS, a redirect or a Content-Security-Policy ' +
      'can stop it: see the console of the browser.',
  );
}

function requestTimedOut(): ElementsError {
  const seconds = REQUEST_MS / 1000;
  return new ElementsError('TIMEOUT', `The request took longer than ${seconds} seconds.`);
}

async function send(request: JsonRequest, signal: AbortSignal): Promise<Response> {
  const { url, headers = {}, body, redirect = 'follow' } = request;
  const sent = new Headers({ Accept: JSON_TYPE, 'Content-Type': JSON_TYPE });
  for (const [name, value] of Object.entries(headers)) sent.set(name, value);
  return fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: sent,
    body: JSON.stringify(body),
    redirect,
    signal,
  });
}

/** What `text` holds as JSON, or undefined when it holds none. */
function parse(text = ''): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * POSTs JSON once, with cookies, and gives the answer whatever its status. Rejects with an
 * ElementsError: REQUEST_FAILED without an HTTP answer, TIMEOUT after REQUEST_MS.
 */
export async function postJson(request: JsonRequest): Promise<JsonAnswer> {
  const abort = new AbortController();
  const timers: ReturnType<typeof setTimeout>[] = [];
  // Aborts the request after `ms`. The wait for it is raced against this promise, because a page
  // can have a fetch of its own that ignores the signal.
  const limit = (ms: number) =>
    new Promise<undefined>((resolve) => {
      const end = () => {
        resolve(undefined);
        abort.abort();
      };
      timers.push(setTimeout(end, ms));
    });
  const inTotal = limit(REQUEST_MS);
  try {
    const sent = send(request, abort.signal).catch(requestFailed);
    const response = await Promise.race([sent, inTotal]);
    if (response === undefined) throw requestTimedOut();
    const { ok, status } = response;
    const text = await Promise.race(
      ok
        ? [response.text().catch(requestFailed), inTotal]
        : [response.text().catch(() => ''), inTotal, limit(ERROR_BODY_MS)],
    );
    if (ok && text === undefined) throw requestTimedOut();
    return { ok, status, body: parse(text) };
  } finally {
    for (const timer of timers) clearTimeout(timer);
  }
}
